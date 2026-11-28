package boardssh

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path"
	"strconv"
	"sync"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

const connectTimeout = 15 * time.Second

// Client owns the SSH transport shared by command and SFTP channels.
type Client struct {
	transport   net.Conn
	ssh         *ssh.Client
	fingerprint string
	operation   sync.Mutex
}

type CommandResult struct {
	Code   int
	Output string
}

type Progress interface {
	Update(sent, total int64)
}

func Connect(host string, port int, username, password string) (*Client, error) {
	var fingerprint string
	challengeAnswered := false
	config := &ssh.ClientConfig{
		User: username,
		Auth: []ssh.AuthMethod{
			ssh.Password(password),
			ssh.KeyboardInteractive(func(_, _ string, questions []string, echo []bool) ([]string, error) {
				if len(questions) == 0 {
					return nil, nil
				}
				if challengeAnswered || len(questions) != 1 || echo[0] {
					return nil, errors.New("unsupported keyboard-interactive authentication challenge")
				}
				challengeAnswered = true
				return []string{password}, nil
			}),
		},
		// Keep the existing first-connection behavior for boards without a provisioned host key.
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			fingerprint = ssh.FingerprintSHA256(key)
			return nil
		},
	}
	address := net.JoinHostPort(host, strconv.Itoa(port))
	deadline := time.Now().Add(connectTimeout)
	socket, err := (&net.Dialer{Deadline: deadline}).Dial("tcp", address)
	if err != nil {
		return nil, fmt.Errorf("SSH connect: %w", err)
	}
	if err = socket.SetDeadline(deadline); err != nil {
		socket.Close()
		return nil, err
	}
	connection, channels, requests, err := ssh.NewClientConn(socket, address, config)
	if err != nil {
		socket.Close()
		return nil, fmt.Errorf("SSH connect: %w", err)
	}
	if err = socket.SetDeadline(time.Time{}); err != nil {
		connection.Close()
		return nil, err
	}
	return &Client{transport: socket, ssh: ssh.NewClient(connection, channels, requests), fingerprint: fingerprint}, nil
}

func (client *Client) Fingerprint() string {
	return client.fingerprint
}

func (client *Client) Disconnect() {
	// Closing the socket also unblocks commands and uploads waiting for the board.
	_ = client.transport.Close()
}

func (client *Client) Exec(command string, timeoutSeconds int) (*CommandResult, error) {
	client.operation.Lock()
	defer client.operation.Unlock()
	deadline := time.Now().Add(time.Duration(timeoutSeconds) * time.Second)
	if err := client.transport.SetDeadline(deadline); err != nil {
		return nil, err
	}
	defer client.transport.SetDeadline(time.Time{})

	session, err := client.ssh.NewSession()
	if err != nil {
		return nil, commandError(deadline, err)
	}
	defer session.Close()
	output, err := session.CombinedOutput(command)
	var exit *ssh.ExitError
	switch {
	case err == nil:
		return &CommandResult{Code: 0, Output: string(output)}, nil
	case errors.As(err, &exit):
		return &CommandResult{Code: exit.ExitStatus(), Output: string(output)}, nil
	default:
		return nil, commandError(deadline, err)
	}
}

func commandError(deadline time.Time, err error) error {
	if !time.Now().Before(deadline) {
		return errors.New("SSH command timed out")
	}
	return fmt.Errorf("SSH command: %w", err)
}

func (client *Client) Upload(localPath, remotePath string, progress Progress) error {
	client.operation.Lock()
	defer client.operation.Unlock()
	local, err := os.Open(localPath)
	if err != nil {
		return err
	}
	defer local.Close()
	info, err := local.Stat()
	if err != nil {
		return err
	}
	remote, err := sftp.NewClient(client.ssh)
	if err != nil {
		return err
	}
	defer remote.Close()
	file, err := remote.Create(remotePath)
	if err != nil {
		return err
	}
	total := info.Size()
	var sent, reported int64
	reader := io.TeeReader(local, writerFunc(func(data []byte) (int, error) {
		sent += int64(len(data))
		if progress != nil && sent-reported >= 256*1024 && sent < total {
			progress.Update(sent, total)
			reported = sent
		}
		return len(data), nil
	}))
	_, transferErr := file.ReadFromWithConcurrency(reader, 0)
	if err = errors.Join(transferErr, file.Close()); err != nil {
		return err
	}
	if progress != nil {
		progress.Update(sent, total)
	}
	return nil
}

type writerFunc func([]byte) (int, error)

func (write writerFunc) Write(data []byte) (int, error) {
	return write(data)
}

func (client *Client) WritePrivateFile(remotePath, text string) error {
	client.operation.Lock()
	defer client.operation.Unlock()
	if err := client.transport.SetDeadline(time.Now().Add(connectTimeout)); err != nil {
		return err
	}
	defer client.transport.SetDeadline(time.Time{})
	remote, err := sftp.NewClient(client.ssh)
	if err != nil {
		return err
	}
	defer remote.Close()

	// The SFTP create request uses server defaults. Put credentials into the file only after chmod.
	var suffix [16]byte
	if _, err = rand.Read(suffix[:]); err != nil {
		return err
	}
	temp := path.Join(path.Dir(remotePath), ".rubik-ssh-"+hex.EncodeToString(suffix[:]))
	file, err := remote.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		return err
	}
	defer remote.Remove(temp)
	if err = file.Chmod(0o600); err != nil {
		file.Close()
		return err
	}
	_, writeErr := file.Write([]byte(text))
	if err = errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	if _, ok := remote.HasExtension("posix-rename@openssh.com"); ok {
		return remote.PosixRename(temp, remotePath)
	}
	return remote.Rename(temp, remotePath)
}
