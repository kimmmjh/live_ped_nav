package expo.modules.boardssh

import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.ChannelSftp
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.SftpProgressMonitor
import com.jcraft.jsch.UIKeyboardInteractive
import com.jcraft.jsch.UserInfo
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.URI
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

internal class BoardSshException(message: String, cause: Throwable? = null) :
  CodedException("ERR_BOARD_SSH", message, cause)

/**
 * Minimal SSH client used to install the field-capture service on a new RUBIK Pi from the phone:
 * password login, running a command and collecting its output, and SFTP uploads.
 */
class BoardSshModule : Module() {
  private val sessions = ConcurrentHashMap<String, Session>()

  private fun session(id: String) = sessions[id] ?: throw BoardSshException("SSH 연결이 닫혔습니다.")

  private fun sftp(id: String) = (session(id).openChannel("sftp") as ChannelSftp).also { it.connect(15_000) }

  override fun definition() = ModuleDefinition {
    Name("BoardSsh")
    Events("onUploadProgress")

    AsyncFunction("connect") Coroutine { host: String, port: Int, username: String, password: String ->
      withContext(Dispatchers.IO) {
        val jsch = JSch()
        val session = jsch.getSession(username, host, port)
        session.setPassword(password)
        session.userInfo = PasswordAnswer(password)
        // Reached over the user's own Tailscale network; the host key fingerprint is shown in the app.
        session.setConfig("StrictHostKeyChecking", "no")
        session.setConfig("PreferredAuthentications", "password,keyboard-interactive")
        // One try per method: a wrong password must not burn through sshd's MaxAuthTries.
        session.setConfig("MaxAuthTries", "2")
        try {
          session.connect(15_000)
        } catch (error: Exception) {
          throw BoardSshException(error.message ?: "SSH connection failed", error)
        }
        val id = UUID.randomUUID().toString()
        sessions[id] = session
        mapOf("id" to id, "fingerprint" to (session.hostKey?.getFingerPrint(jsch) ?: ""))
      }
    }

    // Runs a command and returns its exit code and combined stdout/stderr.
    AsyncFunction("exec") Coroutine { id: String, command: String, timeoutSeconds: Int ->
      withContext(Dispatchers.IO) {
        val channel = session(id).openChannel("exec") as ChannelExec
        channel.setCommand(command)
        val stdout = channel.inputStream
        val stderr = channel.errStream
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        channel.connect(15_000)
        val deadline = System.currentTimeMillis() + timeoutSeconds * 1000L
        try {
          while (true) {
            var read = false
            for (stream in arrayOf(stdout, stderr)) {
              while (stream.available() > 0) {
                val count = stream.read(buffer)
                if (count <= 0) break
                output.write(buffer, 0, count)
                read = true
              }
            }
            if (channel.isClosed && stdout.available() == 0 && stderr.available() == 0) break
            if (System.currentTimeMillis() > deadline) throw BoardSshException("명령 시간이 초과됐습니다.")
            if (!read) Thread.sleep(50)
          }
          mapOf("code" to channel.exitStatus, "output" to output.toString(Charsets.UTF_8.name()))
        } finally {
          channel.disconnect()
        }
      }
    }

    AsyncFunction("upload") Coroutine { id: String, localUri: String, remotePath: String ->
      withContext(Dispatchers.IO) {
        val file = if (localUri.startsWith("file:")) File(URI(localUri)) else File(localUri)
        val total = file.length()
        val channel = sftp(id)
        try {
          var sent = 0L
          var reported = 0L
          file.inputStream().use { input ->
            channel.put(input, remotePath, object : SftpProgressMonitor {
              override fun init(op: Int, src: String?, dest: String?, max: Long) {}
              override fun count(count: Long): Boolean {
                sent += count
                if (sent - reported >= 256 * 1024 || sent == total) {
                  reported = sent
                  sendEvent("onUploadProgress", mapOf("id" to id, "sent" to sent.toDouble(), "total" to total.toDouble()))
                }
                return sessions.containsKey(id)
              }
              override fun end() {}
            }, ChannelSftp.OVERWRITE)
          }
        } catch (error: BoardSshException) {
          throw error
        } catch (error: Exception) {
          throw BoardSshException(error.message ?: "SFTP upload failed", error)
        } finally {
          channel.disconnect()
        }
      }
    }

    // Writes a small private file (mode 600) without putting its contents on a command line.
    AsyncFunction("writePrivateFile") Coroutine { id: String, remotePath: String, text: String ->
      withContext(Dispatchers.IO) {
        val channel = sftp(id)
        try {
          channel.put(text.toByteArray(Charsets.UTF_8).inputStream(), remotePath, ChannelSftp.OVERWRITE)
          channel.chmod("600".toInt(8), remotePath)
        } catch (error: Exception) {
          throw BoardSshException(error.message ?: "SFTP write failed", error)
        } finally {
          channel.disconnect()
        }
      }
    }

    Function("disconnect") { id: String ->
      sessions.remove(id)?.disconnect()
      Unit
    }

    OnDestroy {
      sessions.values.forEach { it.disconnect() }
      sessions.clear()
    }
  }
}

private class PasswordAnswer(private val password: String) : UserInfo, UIKeyboardInteractive {
  override fun getPassphrase(): String? = null
  override fun getPassword(): String = password
  override fun promptPassword(message: String?) = true
  override fun promptPassphrase(message: String?) = false
  override fun promptYesNo(message: String?) = true
  override fun showMessage(message: String?) {}
  override fun promptKeyboardInteractive(
    destination: String?, name: String?, instruction: String?, prompt: Array<String>?, echo: BooleanArray?,
  ): Array<String> = Array(prompt?.size ?: 0) { password }
}
