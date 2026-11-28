package boardssh

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

const probePassword = "boardssh-fixture-only"

func TestEd25519SSHAndSFTP(t *testing.T) {
	for _, interactive := range []bool{false, true} {
		t.Run(strconv.FormatBool(interactive), func(t *testing.T) {
			root := t.TempDir()
			address, fingerprint := serveTestSSH(t, root, "127.0.0.1:0", interactive)
			port := address.Port
			if _, err := Connect("127.0.0.1", port, "rubik", "wrong-password"); err == nil {
				t.Fatal("invalid credentials were accepted")
			}
			client, err := Connect("127.0.0.1", port, "rubik", probePassword)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(client.Disconnect)
			if client.Fingerprint() != fingerprint {
				t.Fatalf("unexpected host key fingerprint %s", client.Fingerprint())
			}
			result, err := client.Exec("probe-exit", 5)
			if err != nil || result.Code != 17 || !strings.Contains(result.Output, "stdout") || !strings.Contains(result.Output, "stderr") {
				t.Fatalf("exec = %+v, %v", result, err)
			}

			data := bytes.Repeat([]byte("rubik"), 120000)
			local := filepath.Join(t.TempDir(), "local.tar.gz")
			if err := os.WriteFile(local, data, 0o600); err != nil {
				t.Fatal(err)
			}
			report := &uploadProgress{}
			if err := client.Upload(local, "remote.tar.gz", report); err != nil {
				t.Fatal(err)
			}
			uploaded, err := os.ReadFile(filepath.Join(root, "remote.tar.gz"))
			if err != nil || !bytes.Equal(data, uploaded) || report.sent != int64(len(data)) || report.calls < 2 {
				t.Fatalf("upload = %d bytes, progress %+v, %v", len(uploaded), report, err)
			}
			for _, text := range []string{"first\n", "replaced\n"} {
				if err := client.WritePrivateFile(".rubik-setup-pw", text); err != nil {
					t.Fatal(err)
				}
				private := filepath.Join(root, ".rubik-setup-pw")
				contents, err := os.ReadFile(private)
				if err != nil || string(contents) != text {
					t.Fatalf("credential file contents differ: %v", err)
				}
			}
			if _, err = client.Exec("probe-timeout", 1); err == nil || !strings.Contains(err.Error(), "timed out") {
				t.Fatalf("command timeout = %v", err)
			}
		})
	}
}

type uploadProgress struct {
	sent  int64
	calls int
}

func (progress *uploadProgress) Update(sent, _ int64) {
	progress.sent = sent
	progress.calls++
}

func serveTestSSH(t *testing.T, root, listen string, interactive bool) (*net.TCPAddr, string) {
	t.Helper()
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(key)
	if err != nil {
		t.Fatal(err)
	}
	config := &ssh.ServerConfig{}
	config.AddHostKey(signer)
	reject := &ssh.ServerAuthError{}
	if interactive {
		config.KeyboardInteractiveCallback = func(_ ssh.ConnMetadata, challenge ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
			answers, err := challenge("", "", []string{"Password: "}, []bool{false})
			if err != nil || len(answers) != 1 || answers[0] != probePassword {
				return nil, reject
			}
			return nil, nil
		}
	} else {
		config.PasswordCallback = func(_ ssh.ConnMetadata, password []byte) (*ssh.Permissions, error) {
			if string(password) != probePassword {
				return nil, reject
			}
			return nil, nil
		}
	}
	listener, err := net.Listen("tcp", listen)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			socket, err := listener.Accept()
			if err != nil {
				return
			}
			go handleTestSSH(socket, config, root)
		}
	}()
	return listener.Addr().(*net.TCPAddr), ssh.FingerprintSHA256(signer.PublicKey())
}

func handleTestSSH(socket net.Conn, config *ssh.ServerConfig, root string) {
	defer socket.Close()
	conn, channels, requests, err := ssh.NewServerConn(socket, config)
	if err != nil {
		return
	}
	defer conn.Close()
	go ssh.DiscardRequests(requests)
	for incoming := range channels {
		channel, requests, err := incoming.Accept()
		if err != nil {
			return
		}
		go handleTestChannel(channel, requests, root)
	}
}

func handleTestChannel(channel ssh.Channel, requests <-chan *ssh.Request, root string) {
	defer channel.Close()
	for request := range requests {
		var payload struct{ Value string }
		if ssh.Unmarshal(request.Payload, &payload) != nil {
			request.Reply(false, nil)
			continue
		}
		switch {
		case request.Type == "subsystem" && payload.Value == "sftp":
			server, err := sftp.NewServer(channel, sftp.WithServerWorkingDirectory(root))
			request.Reply(err == nil, nil)
			if err == nil {
				defer server.Close()
				_ = server.Serve()
			}
		case request.Type == "exec":
			request.Reply(true, nil)
			var status uint32 = 17
			switch payload.Value {
			case "probe-exit":
				io.WriteString(channel, "stdout")
				io.WriteString(channel.Stderr(), "stderr")
			case "probe-timeout":
				time.Sleep(2 * time.Second)
			default:
				status = 127
			}
			channel.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{status}))
		default:
			request.Reply(false, nil)
			continue
		}
		return
	}
}
