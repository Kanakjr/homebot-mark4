package dev.homebot.app.pages

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.homebot.app.home.HomeError
import dev.homebot.app.home.Server
import dev.homebot.app.ui.*
import kotlinx.coroutines.launch

const val NEARBY = "android.permission.ACCESS_LOCAL_NETWORK"
/** Android 17 asks before an app may talk to things on the home network. Older versions simply allow it. */
fun mayReachHome(c: android.content.Context) = Build.VERSION.SDK_INT < 37 || c.checkSelfPermission(NEARBY) == PackageManager.PERMISSION_GRANTED

@Composable
fun Field(value: String, hint: String, modifier: Modifier = Modifier, label: String = hint, secret: Boolean = false, type: KeyboardType = KeyboardType.Text, action: ImeAction = ImeAction.Go, enabled: Boolean = true, plain: Boolean = false, go: () -> Unit, change: (String) -> Unit) {
    val p = pal
    BasicTextField(value, change, modifier.semantics { contentDescription = label }, enabled, textStyle = TextStyle(LocalInk.current, 16.sp, fontFamily = sans), singleLine = true, cursorBrush = SolidColor(p.accent),
        keyboardOptions = KeyboardOptions(if (secret || type == KeyboardType.Uri) KeyboardCapitalization.None else KeyboardCapitalization.Sentences, autoCorrectEnabled = !(secret || type == KeyboardType.Uri), keyboardType = if (secret) KeyboardType.Password else type, imeAction = action),
        keyboardActions = KeyboardActions { go() }, visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None) { inner ->
        Box(Modifier.heightIn(min = 52.dp).then(if (plain) Modifier else Modifier.background(p.track, RoundedCornerShape(16.dp)).padding(horizontal = 16.dp)), Alignment.CenterStart) { if (value.isEmpty()) T(hint, 16, color = p.muted, lines = 1); inner() }
    }
}

@Composable
fun SetupView() {
    val home = LocalHome.current; val p = pal; val c = LocalContext.current; val scope = rememberCoroutineScope()
    var address by remember { mutableStateOf(home.vault?.address.orEmpty()) }; var key by remember { mutableStateOf("") }; var problem by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }
    fun connect() {
        if (busy) return
        val url = Server.parse(address)
        if (url == null) { problem = "That isn’t an address HomeBot can use. Outside your home it must start with https://."; return }
        if (key.isBlank()) { problem = "Enter the key too."; return }
        busy = true; problem = null
        scope.launch {
            val s = Server(url, key.trim())
            when (val e = home.check(s)) {
                null -> { home.vault?.save(s); key = ""; home.connect(s) }
                HomeError.BadKey -> problem = "HomeBot didn’t accept that key."
                is HomeError.Said -> problem = e.words
                is HomeError.Server -> problem = "HomeBot answered with an error (${e.code}). Try again in a moment."
                else -> problem = "HomeBot didn’t answer. Check that this phone is on the Wi-Fi at home" + if (mayReachHome(c)) "." else " and that HomeBot may use nearby devices, in Settings, Apps, HomeBot."
            }
            busy = false
        }
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { connect() }
    fun start() { if (Server.parse(address)?.let { Server.isHome(it.host) } == true && !mayReachHome(c)) ask.launch(NEARBY) else connect() }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).safeDrawingPadding().padding(20.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Card(Modifier.widthIn(max = 520.dp), pad = 24.dp, gap = 16.dp) {
            T("Connect to HomeBot", 32, 700, tight = -0.02f)
            T("Enter your server’s address and key once. The key is encrypted and stays on this phone.", 16, color = p.muted)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { T("Address", 14, 600); Field(address, "my-mac.local:8321", Modifier.fillMaxWidth(), "Address", type = KeyboardType.Uri, action = ImeAction.Next, go = {}) { address = it } }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { T("Key", 14, 600); Field(key, "Paste the HomeBot key", Modifier.fillMaxWidth(), "Key", secret = true, go = ::start) { key = it } }
            problem?.let { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Sym("exclamationmark.triangle.fill", 20, p.warn); T(it, 15, 600, p.warn) } }
            Row(Modifier.fillMaxWidth().tap("Connect", enabled = !busy) { start() }.height(54.dp).background(p.selection, RoundedCornerShape(18.dp)), Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                if (busy) Waiting(Color.White, 20.dp); T(if (busy) "Connecting…" else "Connect", 17, 700, Color.White)
            }
            Box(Modifier.fillMaxWidth().tap { home.startDemo() }.height(44.dp), Alignment.Center) { T("Look around with a sample home", 16, 600, p.accent) }
        }
    }
}

/** A phone that already knows its home still has to be allowed onto the network once. */
@Composable
fun AskForHome() {
    val c = LocalContext.current; val home = LocalHome.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) home.tryAgain() }
    LaunchedEffect(Unit) { if (home.client != null && Server.isHome(home.client!!.server.origin.host) && !mayReachHome(c)) ask.launch(NEARBY) }
}
