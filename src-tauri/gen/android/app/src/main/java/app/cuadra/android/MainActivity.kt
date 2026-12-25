package app.cuadra.android

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.provider.OpenableColumns
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import kotlin.concurrent.thread
import org.json.JSONObject

/** Lo que Tauri no cubre en Android: barras del sistema, teclado, lo compartido, impresión y vibración. */
class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  private var sharedText = ""
  private var sharedFile: Uri? = null
  private var background = Color.WHITE

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false

    // La app se dibuja entre las barras y sobre el teclado; el hueco lo pinta el fondo, del color del tema.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val area = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime(),
      )
      view.setPadding(area.left, area.top, area.right, area.bottom)
      WindowInsetsCompat.CONSUMED
    }

    if (savedInstanceState == null) dropCameraPhotos()

    // Al reabrir desde «Recientes» llega otra vez el mismo intent: ese texto ya se recibió.
    val fromHistory = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (savedInstanceState == null && !fromHistory) receive(intent)
  }

  /** Lo que dejó la cámara: la foto elegida ya está en el libro, y nadie más limpia esta carpeta. */
  private fun dropCameraPhotos() = thread {
    getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.listFiles()?.forEach { it.delete() }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (receive(intent)) webView?.evaluateJavascript("dispatchEvent(new Event('cuadra:compartido'))", null)
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.setBackgroundColor(getColor(R.color.fondo))
    webView.addJavascriptInterface(Bridge(), "CuadraAndroid")
  }

  private fun receive(intent: Intent): Boolean {
    if (intent.action != Intent.ACTION_SEND) return false
    val file = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
    if (file != null) {
      // Solo lo que otra app presta: un `file://` podría señalar dentro de la carpeta de Cuadra.
      if (file.scheme != ContentResolver.SCHEME_CONTENT || file.authority?.startsWith(packageName) == true) return false
      synchronized(this) { sharedFile = file }
      return true
    }
    if (intent.type != "text/plain") return false
    // Uno de más: así la web sabe que no cabía entero y lo dice, en vez de recibirlo cortado.
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.take(MAX_SHARED + 1) ?: return false
    synchronized(this) { sharedText = text }
    return true
  }

  private val sharedCopy by lazy { File(cacheDir, "compartido") }

  /** Copia contando: el tamaño que declara la otra app puede faltar o mentir. */
  private fun copyShared(input: InputStream, out: OutputStream): Long {
    val chunk = ByteArray(CHUNK)
    var total = 0L
    while (true) {
      val read = input.read(chunk)
      if (read < 0) return total
      total += read
      if (total > MAX_SHARED_FILE) return TOO_BIG
      out.write(chunk, 0, read)
    }
  }

  /** Puente con `src/data/tauri/nativeShell.ts`. El webview llama desde otro hilo. */
  private inner class Bridge {
    @JavascriptInterface
    fun setBars(dark: Boolean, color: String) = runOnUiThread {
      val background = try { Color.parseColor(color) } catch (_: IllegalArgumentException) { return@runOnUiThread }
      this@MainActivity.background = background
      findViewById<View>(android.R.id.content).setBackgroundColor(background)
      webView?.setBackgroundColor(background)
      WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = !dark
        isAppearanceLightNavigationBars = !dark
      }
    }

    @JavascriptInterface
    fun takeSharedText(): String = synchronized(this@MainActivity) { sharedText.also { sharedText = "" } }

    /** Copia el archivo a la caché de la app, porque el permiso para leerlo dura lo que esta pantalla, y dice cómo es. */
    @JavascriptInterface
    fun takeSharedFile(): String {
      val uri = synchronized(this@MainActivity) { sharedFile.also { sharedFile = null } } ?: return ""
      val name = try {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
      } catch (_: RuntimeException) { null }
      val size = try {
        contentResolver.openInputStream(uri)?.use { input -> sharedCopy.outputStream().use { copyShared(input, it) } } ?: -1L
      } catch (_: IOException) { -1L } catch (_: RuntimeException) { -1L }
      if (size < 0) sharedCopy.delete()
      return JSONObject().put("name", name ?: "").put("type", contentResolver.getType(uri) ?: "").put("size", size).toString()
    }

    @JavascriptInterface
    fun readSharedFile(offset: Double): String = try {
      RandomAccessFile(sharedCopy, "r").use { file ->
        file.seek(offset.toLong())
        val chunk = ByteArray(CHUNK)
        val read = file.read(chunk)
        if (read <= 0) "" else Base64.encodeToString(chunk, 0, read, Base64.NO_WRAP)
      }
    } catch (_: IOException) { "" }

    @JavascriptInterface
    fun dropSharedFile() {
      sharedCopy.delete()
    }

    @JavascriptInterface
    fun print() = runOnUiThread {
      val view = webView ?: return@runOnUiThread
      val title = view.title?.takeIf { it.isNotBlank() } ?: getString(R.string.app_name)
      // El fondo del webview también se imprime, márgenes incluidos: en papel, blanco aunque el tema sea oscuro.
      view.setBackgroundColor(Color.WHITE)
      val adapter = AfterPrint(view.createPrintDocumentAdapter(title)) {
        view.setBackgroundColor(background)
        view.evaluateJavascript("dispatchEvent(new Event('afterprint'))", null)
      }
      (getSystemService(Context.PRINT_SERVICE) as PrintManager).print(title, adapter, PrintAttributes.Builder().build())
    }

    /** Vibra como el resto del teléfono: si la persona apagó la respuesta táctil, calla. No pide permiso. */
    @JavascriptInterface
    fun haptic(kind: String) = runOnUiThread {
      val named = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
      val feedback = when (kind) {
        "key" -> HapticFeedbackConstants.KEYBOARD_TAP
        "hold" -> HapticFeedbackConstants.LONG_PRESS
        "stamp" -> if (named) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
        "warn" -> if (named) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
        else -> return@runOnUiThread
      }
      webView?.performHapticFeedback(feedback)
    }
  }

  /** El adaptador del webview, avisando al terminar (la web espera `afterprint` para quitar sus estilos). */
  private class AfterPrint(private val inner: PrintDocumentAdapter, private val done: () -> Unit) : PrintDocumentAdapter() {
    override fun onStart() = inner.onStart()

    override fun onLayout(old: PrintAttributes?, new: PrintAttributes, signal: CancellationSignal?, callback: LayoutResultCallback, extras: Bundle?) =
      inner.onLayout(old, new, signal, callback, extras)

    override fun onWrite(pages: Array<out PageRange>, destination: ParcelFileDescriptor, signal: CancellationSignal?, callback: WriteResultCallback) =
      inner.onWrite(pages, destination, signal, callback)

    override fun onFinish() {
      inner.onFinish()
      done()
    }
  }

  private companion object {
    const val MAX_SHARED = 500_000
    const val CHUNK = 512 * 1024
    /** El mismo tope que `compartir-sw.js`. */
    const val MAX_SHARED_FILE = 200L * 1024 * 1024
    const val TOO_BIG = -2L
  }
}
