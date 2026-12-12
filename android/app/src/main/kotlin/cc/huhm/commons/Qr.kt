package cc.huhm.commons

import android.Manifest
import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.navigation.NavHostController
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun QrScan(nav: NavHostController) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var granted by remember { mutableStateOf(false) }
    var handled by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it }
    LaunchedEffect(Unit) { ask.launch(Manifest.permission.CAMERA) }
    Column(Modifier.fillMaxSize().background(commonsPaper())) {
        Text(context.tr("common.back"), modifier = Modifier.padding(16.dp).clickableBack { nav.popBackStack() }, color = commonsInk())
        Text(context.tr("friends.scan"), fontFamily = commonsSans(), fontSize = 28.sp, modifier = Modifier.padding(horizontal = 16.dp))
        if (!granted) {
            Text(context.tr("error.generic"), modifier = Modifier.padding(16.dp), color = commonsInk())
        } else {
            AndroidView(
                factory = { ctx ->
                    val view = PreviewView(ctx)
                    val future = ProcessCameraProvider.getInstance(ctx)
                    future.addListener({
                        val provider = future.get()
                        val preview = Preview.Builder().build().also { it.setSurfaceProvider(view.surfaceProvider) }
                        val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                        analysis.setAnalyzer(ContextCompat.getMainExecutor(ctx)) { image ->
                            val text = decodeQr(image)
                            image.close()
                            val token = inviteToken(text.orEmpty())
                            if (token.isNotBlank() && !handled) {
                                handled = true
                                nav.navigate("add/$token")
                            }
                        }
                        provider.unbindAll()
                        provider.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                    }, ContextCompat.getMainExecutor(ctx))
                    view
                },
                modifier = Modifier.fillMaxSize().padding(16.dp),
            )
        }
    }
}

private fun decodeQr(image: ImageProxy): String? {
    return try {
        val plane = image.planes.firstOrNull() ?: return null
        val buffer = plane.buffer
        val data = ByteArray(buffer.remaining())
        buffer.get(data)
        val source = PlanarYUVLuminanceSource(
            data,
            plane.rowStride,
            image.height,
            0,
            0,
            image.width,
            image.height,
            false,
        )
        MultiFormatReader().decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
    } catch (_: Exception) {
        null
    }
}

@Composable
fun MyQr(nav: NavHostController) {
    val context = LocalContext.current
    var url by remember { mutableStateOf("") }
    var image by remember { mutableStateOf<androidx.compose.ui.graphics.ImageBitmap?>(null) }
    LaunchedEffect(Unit) {
        val res = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/me/qr") }
        url = res.optString("url")
        if (url.isNotBlank()) {
            val matrix = QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 512, 512)
            val bitmap = Bitmap.createBitmap(512, 512, Bitmap.Config.ARGB_8888)
            for (x in 0 until 512) {
                for (y in 0 until 512) bitmap.setPixel(x, y, if (matrix.get(x, y)) 0xFF171715.toInt() else 0xFFF2F0EB.toInt())
            }
            image = bitmap.asImageBitmap()
        }
    }
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), modifier = Modifier.clickableBack { nav.popBackStack() }, color = commonsInk())
        Text(context.tr("friends.myQr"), fontFamily = commonsSans(), fontSize = 28.sp)
        image?.let { Image(it, contentDescription = context.tr("friends.myQr"), modifier = Modifier.padding(top = 16.dp).size(240.dp)) }
        if (url.isNotBlank()) Text(url, modifier = Modifier.padding(top = 12.dp), fontFamily = commonsSans())
    }
}

fun inviteToken(text: String): String {
    val token = text.substringAfterLast("/add/").substringBefore('?').substringBefore('#')
    return if (token.isNotBlank() && token != text) token else ""
}

private fun Modifier.clickableBack(onClick: () -> Unit): Modifier = this.clickable(onClick = onClick).padding(vertical = 8.dp)
