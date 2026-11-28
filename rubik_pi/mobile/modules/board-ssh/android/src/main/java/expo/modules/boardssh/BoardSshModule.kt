package expo.modules.boardssh

import expo.modules.boardssh.nativebridge.boardssh.Boardssh
import expo.modules.boardssh.nativebridge.boardssh.Client
import expo.modules.boardssh.nativebridge.boardssh.Progress
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.URI
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class BoardSshModule : Module() {
  private val sessions = ConcurrentHashMap<String, Client>()

  private fun session(id: String) = sessions[id]
    ?: throw CodedException("ERR_BOARD_SSH", "SSH 연결이 닫혔습니다.", null)

  override fun definition() = ModuleDefinition {
    Name("BoardSsh")
    Events("onUploadProgress")

    AsyncFunction("connect") Coroutine { host: String, port: Int, username: String, password: String ->
      withContext(Dispatchers.IO) {
        val client = Boardssh.connect(host, port.toLong(), username, password)
        val id = UUID.randomUUID().toString()
        sessions[id] = client
        mapOf("id" to id, "fingerprint" to client.fingerprint())
      }
    }

    AsyncFunction("exec") Coroutine { id: String, command: String, timeoutSeconds: Int ->
      withContext(Dispatchers.IO) {
        val result = session(id).exec(command, timeoutSeconds.toLong())
        mapOf("code" to result.code.toInt(), "output" to result.output)
      }
    }

    AsyncFunction("upload") Coroutine { id: String, localUri: String, remotePath: String ->
      withContext(Dispatchers.IO) {
        val path = if (localUri.startsWith("file:")) File(URI(localUri)).path else localUri
        session(id).upload(path, remotePath, Progress { sent, total ->
          sendEvent("onUploadProgress", mapOf("id" to id, "sent" to sent.toDouble(), "total" to total.toDouble()))
        })
      }
    }

    AsyncFunction("writePrivateFile") Coroutine { id: String, remotePath: String, text: String ->
      withContext(Dispatchers.IO) { session(id).writePrivateFile(remotePath, text) }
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
