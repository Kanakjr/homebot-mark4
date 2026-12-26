package dev.homebot.app.pages

import android.annotation.SuppressLint
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.homebot.app.R
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonPrimitive

/** Still pictures, refreshed for as long as the view is on screen. */
@Composable
fun CameraStills(camera: String, every: Long, sample: Int?, modifier: Modifier = Modifier) {
    val home = LocalHome.current; var picture by remember(camera) { mutableStateOf<Picture?>(null) }; var misses by remember { mutableIntStateOf(0) }; val pace by rememberUpdatedState(every)
    Box(modifier.background(hex(0x1A2340)), Alignment.Center) {
        val lost = misses > 2; val shown = picture
        if (home.demo) { if (sample != null) Image(painterResource(sample), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        else if (shown != null) Image(shown, null, Modifier.fillMaxSize().graphicsLayer { alpha = if (lost) 0.35f else 1f }, contentScale = ContentScale.Crop) else if (!lost) Waiting(Color.White)
        if (lost && !home.demo) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Sym("video.slash", 20, Color.White); T("The camera isn’t answering", 15, 600, Color.White) }
    }
    if (!home.demo && !home.frozen) Every(0, camera, home.client) {
        val got = attempt { home.client?.frame(camera) }.getOrNull()?.let { withContext(Dispatchers.Default) { decodePicture(it) } }
        if (got != null) { picture = got; misses = 0 } else misses++
        delay(if (misses > 2) maxOf(pace, 5000) else pace)
    }
}

@Composable
fun CameraTag(text: String, live: Boolean = false, modifier: Modifier = Modifier) = Row(modifier.height(34.dp).background(hex(0x0F1730, 0.78f), CircleShape).padding(horizontal = 13.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) { if (live) Box(Modifier.size(8.dp).background(hex(0xFF5B5B), CircleShape)); T(text, 14, 600, Color.White) }

@Composable
fun CameraCard(camera: HomeLayout.Camera, open: () -> Unit) = Box(Modifier.fillMaxWidth().tap("${camera.name}, open live video", always = true, act = open).aspectRatio(16 / 9f).clip(cardShape)) { CameraStills(camera.entity, 5000, R.drawable.sample_camera, Modifier.fillMaxSize()); CameraTag(camera.name, modifier = Modifier.align(Alignment.BottomStart).padding(12.dp)) }

@Composable
fun CameraPage() = Sheet("Camera") { RoomCamera(); T("Live video comes straight from the Mac at home. Nothing is recorded by this app.", 14, color = pal.muted, modifier = Modifier.padding(horizontal = 6.dp)) }

/** The camera in the room, live when it can be and a picture twice a second until then. */
@Composable
fun RoomCamera(modifier: Modifier = Modifier.fillMaxWidth().aspectRatio(16 / 9f)) {
    val home = LocalHome.current; val camera = home.layout.roomCamera ?: return; var live by remember { mutableStateOf(false) }; var turn by remember { mutableIntStateOf(0) }; val scope = rememberCoroutineScope(); val c = home.client
    val seen by animateFloatAsState(if (live) 1f else 0f, label = "live")
    LaunchedEffect(home.frozen) { live = false }
    Box(modifier.clip(cardShape)) {
        CameraStills(camera.entity, if (live) 30_000 else 500, R.drawable.sample_camera, Modifier.fillMaxSize())
        if (!home.demo && !home.frozen && c != null) key(turn) { LiveVideo(c, camera.stream, Modifier.fillMaxSize().graphicsLayer { alpha = seen }) { on -> live = on; if (!on) scope.launch { delay(6000); turn++ } } }
        CameraTag(if (home.demo) "Sample picture" else if (live) "${camera.name}, live" else camera.name, live, Modifier.align(Alignment.BottomStart).padding(14.dp))
    }
}

/** Live video with a fraction of a second of delay. The page inside only ever sees connection details, never the key. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun LiveVideo(client: HomeClient, stream: String, modifier: Modifier, changed: (Boolean) -> Unit) {
    val scope = rememberCoroutineScope(); val tell by rememberUpdatedState(changed)
    val bridge = remember { object {
        var web: WebView? = null; var over = false
        fun end() { if (!over) { over = true; tell(false) } }
        @JavascriptInterface fun offer(sdp: String) { scope.launch(Dispatchers.Main) {
            if (!over) attempt { client.video(stream, sdp) }.onSuccess { web?.evaluateJavascript("pc.setRemoteDescription({type:'answer',sdp:${JsonPrimitive(it)}}).catch(()=>bot.state('failed'))", null) }.onFailure { end() }
        } }
        @JavascriptInterface fun state(s: String) { scope.launch(Dispatchers.Main) { if (!over) if (s == "playing") tell(true) else end() } }
    } }
    // Away from the screen the video stops; coming back starts it again.
    val owner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    DisposableEffect(owner) { val o = androidx.lifecycle.LifecycleEventObserver { _, e -> if (e == androidx.lifecycle.Lifecycle.Event.ON_STOP) { bridge.web?.evaluateJavascript("pc.close()", null); bridge.end() } }; owner.lifecycle.addObserver(o); onDispose { owner.lifecycle.removeObserver(o) } }
    AndroidView({ c -> WebView(c).apply {
        bridge.web = this; settings.javaScriptEnabled = true; settings.mediaPlaybackRequiresUserGesture = false; settings.allowFileAccess = false; settings.allowContentAccess = false
        setBackgroundColor(0); isVerticalScrollBarEnabled = false; isHorizontalScrollBarEnabled = false; setOnTouchListener { _, _ -> true }; importantForAccessibility = android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        addJavascriptInterface(bridge, "bot"); loadDataWithBaseURL(null, PAGE, "text/html", "utf-8", null)
    } }, modifier, onRelease = { bridge.over = true; bridge.web = null; it.removeJavascriptInterface("bot"); it.evaluateJavascript("pc.close()", null); it.destroy() })
}
private const val PAGE = """<!doctype html><meta name=viewport content="width=device-width"><style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}video{width:100%;height:100%;object-fit:cover}</style>
<video id=v autoplay muted playsinline></video><script>
const v=document.getElementById('v'), pc=new RTCPeerConnection(), say=s=>bot.state(s);
let ok=false,last=-1,still=0; pc.addTransceiver('video',{direction:'recvonly'});
pc.ontrack=e=>{v.srcObject=e.streams[0]||new MediaStream([e.track]);v.play().catch(()=>{})};
v.onplaying=()=>{ok=true;say('playing')};
pc.onconnectionstatechange=()=>{if(['failed','closed'].includes(pc.connectionState))say('failed')};
setTimeout(()=>{if(!ok)say('failed')},8000);
setInterval(()=>{if(!ok)return;still=v.currentTime===last?still+1:0;last=v.currentTime;if(still>4)say('failed')},1000);
(async()=>{await pc.setLocalDescription(await pc.createOffer());
 if(pc.iceGatheringState!=='complete')await new Promise(r=>{pc.onicegatheringstatechange=()=>pc.iceGatheringState==='complete'&&r();setTimeout(r,800)});
 bot.offer(pc.localDescription.sdp)})().catch(()=>say('failed'));
</script>"""
