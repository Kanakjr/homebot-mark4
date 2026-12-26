package dev.homebot.app.talk

import android.graphics.Bitmap
import android.graphics.Matrix
import android.util.Size
import androidx.camera.core.*
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.homebot.app.R
import dev.homebot.app.home.attempt
import dev.homebot.app.ui.*
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min

/** What the assistant is looking at: the phone's own camera. Once a second a small picture goes to her; nothing is saved. */
@Composable
fun EyesCard(talk: Talk, small: Boolean) {
    var front by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth().height(if (small) 220.dp else 380.dp).clip(RoundedCornerShape(30.dp)).background(Color.Black)) {
        if (talk.sampleSight) Image(painterResource(R.drawable.sample_camera), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) else Viewfinder(talk, front)
        Row(Modifier.padding(14.dp).height(36.dp).background(Color.Black.copy(alpha = 0.5f), CircleShape).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Sym("eye.fill", 18, Color.White); T("${talk.name} can see this", 14, 600, Color.White) }
        if (!talk.sampleSight) RoundButton("arrow.triangle.2.circlepath.camera", "Use the other camera", Modifier.align(Alignment.BottomEnd).padding(14.dp), 50.dp, 24, SolidColor(Color.Black.copy(alpha = 0.5f)), always = true) { front = !front }
    }
}

@Composable
private fun Viewfinder(talk: Talk, front: Boolean) {
    val c = LocalContext.current; val owner = LocalLifecycleOwner.current
    val view = remember { PreviewView(c).apply { scaleType = PreviewView.ScaleType.FILL_CENTER; implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    val reader = remember { Executors.newSingleThreadExecutor() }
    DisposableEffect(Unit) { onDispose { reader.shutdown() } }
    LaunchedEffect(front) {
        val cameras = attempt { ProcessCameraProvider.awaitInstance(c) }.getOrNull() ?: return@LaunchedEffect talk.stopEyes("The camera couldn’t start.")
        try {
            val size = ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build()
            val preview = Preview.Builder().build().apply { surfaceProvider = view.surfaceProvider }
            var last = 0L
            val look = ImageAnalysis.Builder().setResolutionSelector(size).setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build().apply {
                setAnalyzer(reader) { i -> i.use { val now = System.currentTimeMillis(); if (now - last >= 1000) { last = now; talk.look(jpeg(i.toBitmap(), i.imageInfo.rotationDegrees)) } } }
            }
            cameras.unbindAll()
            cameras.bindToLifecycle(owner, if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA, preview, look)
            kotlinx.coroutines.awaitCancellation()
        } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { talk.stopEyes("The camera couldn’t start.") } finally { cameras.unbindAll() }
    }
    AndroidView({ view }, Modifier.fillMaxSize())
}

/** Long side 1024: enough to read handwriting, about 100 KB. */
fun jpeg(b: Bitmap, turn: Int): ByteArray {
    val k = min(1f, 1024f / max(b.width, b.height))
    val small = Bitmap.createBitmap(b, 0, 0, b.width, b.height, Matrix().apply { postScale(k, k); postRotate(turn.toFloat()) }, true)
    return ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.JPEG, 65, it) }.toByteArray()
}
