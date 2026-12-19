package cc.huhm.commons

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaRecorder
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.core.content.ContextCompat
import java.io.ByteArrayOutputStream
import java.io.File
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import java.util.Locale


@Composable
fun CommonsNav(link: String?) {
    val nav = rememberNavController()
    NavHost(nav, startDestination = "boot") {
        composable("boot") { Boot(nav, link) }
        composable(
            route = "sign?notice={notice}",
            arguments = listOf(navArgument("notice") {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            }),
        ) { entry -> Sign(nav, entry.arguments?.getString("notice")) }
        composable("onboarding") { Onboarding(nav) }
        composable("home") { Home(nav) }
        composable("chat/{id}") { entry -> Chat(nav, entry.arguments?.getString("id").orEmpty()) }
        composable("community/{id}") { entry -> Community(nav, entry.arguments?.getString("id").orEmpty()) }
        composable("settings") { Settings(nav) }
        composable("notifications") { Notes(nav) }
        composable("admin") { Admin(nav) }
        composable("legal/{doc}") { entry -> Legal(nav, entry.arguments?.getString("doc").orEmpty()) }
        composable("add/{token}") { entry -> Add(nav, entry.arguments?.getString("token").orEmpty()) }
        composable("new") { NewCommunity(nav) }
        composable("scan") { QrScan(nav) }
        composable("myqr") { MyQr(nav) }
    }
}

@Composable
private fun Boot(nav: NavHostController, link: String?) {
    val context = LocalContext.current
    val api = context.commonsApp.api
    val alpha = remember { Animatable(0f) }
    val shift = remember { Animatable(12f) }
    val ease = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    LaunchedEffect(Unit) {
        val reduced = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        if (reduced) {
            alpha.snapTo(1f)
            shift.snapTo(0f)
        } else {
            launch {
                alpha.animateTo(1f, tween(640, easing = ease))
            }
            launch {
                shift.animateTo(0f, tween(640, easing = ease))
            }
        }
        val dest = if (api.token.isNullOrBlank()) {
            "sign"
        } else {
            val meResult = runCatching { withContext(Dispatchers.IO) { api.get("/api/v1/me") } }
            val me = meResult.getOrNull()
            if (me != null) {
                if (me.optBoolean("needsOnboarding")) "onboarding" else "home"
            } else {
                val err = meResult.exceptionOrNull()
                if (err is ApiException && (err.status == 401 || err.status == 403)) api.clearSession()
                val notice = when (err) {
                    is ApiException -> {
                        val msg = err.message.orEmpty()
                        if (msg.isBlank() || msg.startsWith("http ")) "intro.failed" else msg
                    }
                    else -> "intro.offline"
                }
                "sign?notice=${android.net.Uri.encode(notice)}"
            }
        }
        val next = if (link?.startsWith("/add/") == true) "add/${link.removePrefix("/add/")}" else dest
        nav.navigate(next) { popUpTo("boot") { inclusive = true } }
    }
    Box(Modifier.fillMaxSize().background(commonsPaper())) {
        LineWaves(Modifier.fillMaxSize(), commonsInk().copy(alpha = 0.45f))
        Text(
            context.tr("splash.word"),
            modifier = Modifier.align(Alignment.Center).graphicsLayer {
                this.alpha = alpha.value
                translationY = shift.value
            },
            fontFamily = commonsSans(),
            fontWeight = FontWeight.SemiBold,
            fontSize = 48.sp,
            letterSpacing = (-1.4).sp,
            color = commonsInk(),
        )
    }
}

@Composable
private fun Sign(nav: NavHostController, notice: String? = null) {
    val context = LocalContext.current
    val model: SignModel = viewModel()
    val t = remember { { key: String -> context.tr(key) } }
    val latin = Locale.getDefault().language == "en"
    val noticeText = remember(notice) { if (notice.isNullOrBlank()) "" else resolveNotice(context, notice) }
    val shown = if (model.busy) "" else model.error.ifBlank { noticeText }
    LaunchedEffect(model.signedIn) {
        if (model.signedIn) nav.navigate("boot") { popUpTo("sign?notice={notice}") { inclusive = true } }
    }
    Box(Modifier.fillMaxSize().background(commonsPaper())) {
        LineWaves(Modifier.fillMaxSize(), commonsInk().copy(alpha = 0.4f))
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Spacer(Modifier.height(36.dp))
            Text(t("land_kicker"), fontFamily = commonsSans(), fontSize = 13.sp, letterSpacing = 2.sp, color = LocalPalette.current.mute)
            Text(t("splash.word"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 64.sp, letterSpacing = (-1.6).sp, color = commonsInk())
            Text(t("land_tag_before"), fontFamily = commonsSans(), fontSize = 28.sp, color = commonsInk())
            Text(
                t("land_tag_accent"),
                fontFamily = if (latin) commonsAccent() else commonsSans(),
                fontStyle = if (latin) FontStyle.Italic else FontStyle.Normal,
                fontWeight = if (latin) FontWeight.Normal else FontWeight.Medium,
                fontSize = 32.sp,
                color = commonsInk(),
            )
            Spacer(Modifier.height(12.dp))
            InkButton(onClick = { model.signIn(context) }) {
                if (model.busy) {
                    CircularProgressIndicator(Modifier.size(16.dp), color = LocalContentColor.current, strokeWidth = 2.dp)
                    Spacer(Modifier.size(8.dp))
                }
                Text(if (model.busy) t("intro.signingIn") else t("intro.signIn"))
            }
            if (shown.isNotEmpty()) {
                Text(
                    shown,
                    color = commonsInk(),
                    fontFamily = commonsSans(),
                    fontSize = 15.sp,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
        }
    }
}

@Composable
private fun Onboarding(nav: NavHostController) {
    val context = LocalContext.current
    val t = { key: String -> context.tr(key) }
    var name by remember { mutableStateOf("") }
    var handle by remember { mutableStateOf("") }
    var age by remember { mutableStateOf("adult") }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(t("onboarding.title"), fontFamily = commonsSans(), fontSize = 28.sp)
        Text(t("onboarding.rules"), fontFamily = commonsSans())
        BasicTextField(name, { name = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        BasicTextField(handle, { handle = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        Row {
            InkButton(onClick = { age = "adult" }) { Text(t("onboarding.adult")) }
            InkButton(onClick = { age = "minor" }) { Text(t("onboarding.minor")) }
        }
        InkButton(onClick = {
            scope.launch {
                withContext(Dispatchers.IO) {
                    val api = context.commonsApp.api
                    api.patch("/api/v1/me", JSONObject().put("displayName", name).put("handle", handle))
                    api.post("/api/v1/me/onboarding", JSONObject().put("rules", true).put("ageGroup", age))
                }
                nav.navigate("home") { popUpTo("onboarding") { inclusive = true } }
            }
        }) { Text(t("onboarding.finish")) }
    }
}

@Composable
private fun Home(nav: NavHostController) {
    val context = LocalContext.current
    val view = LocalView.current
    val pager = rememberPagerState { 5 }
    val scope = rememberCoroutineScope()
    var chats by remember { mutableStateOf(listOf<JSONObject>()) }
    var friends by remember { mutableStateOf(listOf<JSONObject>()) }
    var requests by remember { mutableStateOf(listOf<JSONObject>()) }
    var communities by remember { mutableStateOf(listOf<JSONObject>()) }
    var discover by remember { mutableStateOf(listOf<JSONObject>()) }
    var people by remember { mutableStateOf(listOf<JSONObject>()) }
    var me by remember { mutableStateOf<JSONObject?>(null) }
    var handle by remember { mutableStateOf("") }
    val labels = listOf("tabs.chats", "tabs.friends", "tabs.communities", "tabs.discover", "tabs.me").map { context.tr(it) }
    val notifyPerm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) {
        if (android.os.Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notifyPerm.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) {
            val api = context.commonsApp.api
            chats = api.get("/api/v1/chats").arr("chats")
            val fr = api.get("/api/v1/friends")
            friends = fr.arr("friends")
            requests = fr.arr("requests")
            communities = api.get("/api/v1/communities").arr("mine")
            val disc = api.get("/api/v1/discover")
            discover = disc.arr("communities")
            people = disc.arr("people")
            me = api.get("/api/v1/me")
        }
        while (true) {
            kotlinx.coroutines.delay(20_000)
            chats = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/chats").arr("chats") }.getOrDefault(chats) }
        }
    }
    Box(Modifier.fillMaxSize().background(commonsPaper())) {
        HorizontalPager(pager, Modifier.fillMaxSize().padding(bottom = 96.dp)) { page ->
            when (page) {
                0 -> JsonList(context.tr("tabs.chats"), if (chats.isEmpty()) context.tr("chats.emptyTitle") else null, chats) {
                    nav.navigate("chat/${it.getString("id")}")
                }
                1 -> Column(Modifier.fillMaxSize().padding(16.dp)) {
                    Text(context.tr("tabs.friends"), fontFamily = commonsSans(), fontSize = 28.sp)
                    BasicTextField(handle, { handle = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
                    InkButton(onClick = {
                        scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("toHandle", handle)) } }
                    }) { Text(context.tr("friends.add")) }
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(context.tr("friends.scan"), modifier = Modifier.clickable { nav.navigate("scan") }.padding(vertical = 8.dp), color = commonsInk())
                        Text(context.tr("friends.myQr"), modifier = Modifier.clickable { nav.navigate("myqr") }.padding(vertical = 8.dp), color = commonsInk())
                    }
                    requests.forEach { req ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(if (req.optBoolean("incoming")) req.optString("fromName") else req.optString("toName"), modifier = Modifier.weight(1f))
                            if (req.optBoolean("incoming")) {
                                InkButton(onClick = {
                                    scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests/${req.getString("id")}/accept") } }
                                }) { Text(context.tr("friends.accept")) }
                                InkButton(onClick = {
                                    scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests/${req.getString("id")}/decline") } }
                                }) { Text(context.tr("friends.decline")) }
                            }
                        }
                    }
                    people.forEach { person ->
                        Text(person.optString("displayName") + " @" + person.optString("handle"), modifier = Modifier.clickable {
                            scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("toHandle", person.optString("handle"))) } }
                        }.padding(vertical = 8.dp))
                    }
                    friends.filter { !it.optBoolean("hidden") }.forEach { friend ->
                        Text(context.tr("friends.block"), modifier = Modifier.clickable {
                            scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/blocks", JSONObject().put("identityId", friend.getString("identityId")).put("block", true)) } }
                        }.padding(vertical = 4.dp), color = commonsInk())
                        Text((friend.optString("nickname").ifBlank { friend.optString("displayName") }), modifier = Modifier.clickable {
                            scope.launch {
                                val room = withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/chats/dm", JSONObject().put("identityId", friend.getString("identityId"))) }
                                nav.navigate("chat/${room.getString("roomId")}")
                            }
                        }.padding(vertical = 8.dp), fontFamily = commonsSans())
                    }
                    if (friends.isEmpty()) Text(context.tr("friends.emptyBody"))
                }
                2 -> Column(Modifier.padding(16.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(context.tr("tabs.communities"), fontSize = 28.sp, fontFamily = commonsSans())
                        Text(context.tr("communities.create"), modifier = Modifier.clickable { nav.navigate("new") }, color = commonsInk())
                    }
                    if (communities.isEmpty()) Text(context.tr("communities.emptyBody"))
                    communities.forEach { c ->
                        Text(c.optString("name"), modifier = Modifier.clickable { nav.navigate("community/${c.getString("id")}") }.padding(vertical = 10.dp), fontFamily = commonsSans())
                    }
                }
                3 -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(context.tr("tabs.discover"), fontSize = 28.sp, fontFamily = commonsSans())
                    var query by remember { mutableStateOf("") }
                    Box {
                        BasicTextField(
                            query,
                            { query = it },
                            textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()),
                            modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp),
                        )
                        if (query.isEmpty()) Text(context.tr("discover.search"), color = LocalPalette.current.mute, fontFamily = commonsSans(), modifier = Modifier.padding(12.dp))
                    }
                    LaunchedEffect(query) {
                        kotlinx.coroutines.delay(250)
                        val data = withContext(Dispatchers.IO) {
                            runCatching { context.commonsApp.api.get("/api/v1/discover?q=${java.net.URLEncoder.encode(query.trim(), "UTF-8")}") }.getOrNull()
                        } ?: return@LaunchedEffect
                        discover = data.arr("communities")
                        people = data.arr("people")
                    }
                    Text(context.tr("discover.trending"), fontWeight = FontWeight.Medium, fontFamily = commonsSans())
                    if (discover.isEmpty()) Text(context.tr("discover.empty"), color = LocalPalette.current.mute)
                    discover.forEach { c ->
                        Text(c.optString("name") + " · " + c.optInt("members"), modifier = Modifier.clickable { nav.navigate("community/${c.getString("id")}") }.padding(vertical = 8.dp), fontFamily = commonsSans())
                    }
                    Text(context.tr("discover.people"), fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 8.dp))
                    people.forEach { Text(it.optString("displayName") + " @" + it.optString("handle"), fontFamily = commonsSans()) }
                }
                else -> Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(me?.optJSONObject("profile")?.optString("displayName") ?: context.tr("tabs.me"), fontSize = 28.sp, fontFamily = commonsSans())
                    Text("@" + (me?.optJSONObject("profile")?.optString("handle") ?: ""), fontFamily = commonsSans())
                    Text(context.tr("me.settings"), color = commonsInk(), modifier = Modifier.clickable { nav.navigate("settings") })
                    Text(context.tr("me.notifications"), color = commonsInk(), modifier = Modifier.clickable { nav.navigate("notifications") })
                    if (me?.optBoolean("admin") == true) Text(context.tr("admin.title"), color = commonsInk(), modifier = Modifier.clickable { nav.navigate("admin") })
                }
            }
        }
        GlassTabBar(
            labels = labels,
            index = pager.currentPage,
            onSelect = { i ->
                haptic(view)
                scope.launch { pager.animateScrollToPage(i) }
            },
            modifier = Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp).navigationBarsPadding().fillMaxWidth(),
        )
    }
}

private val AvatarTones = listOf(
    Color(0xFF8C7B6A),
    Color(0xFF6F7F86),
    Color(0xFF7E8770),
    Color(0xFF8A7686),
    Color(0xFF9A8068),
    Color(0xFF6C7A8C),
    Color(0xFF8B7A70),
)

internal fun avatarTone(name: String): Color {
    var n = 0
    name.forEach { n = (n + it.code) % AvatarTones.size }
    return AvatarTones[n]
}

private fun haptic(view: View) {
    view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
}

@Composable
private fun JsonList(title: String, empty: String?, rows: List<JSONObject>, onClick: (JSONObject) -> Unit) {
    LazyColumn(Modifier.fillMaxSize().padding(16.dp)) {
        item { Text(title, fontSize = 28.sp, fontFamily = commonsSans()) }
        if (rows.isEmpty() && empty != null) item { Text(empty, modifier = Modifier.padding(top = 12.dp)) }
        items(rows, key = { it.optString("id") }) { row ->
            val title = row.optString("title").ifBlank { row.optString("name") }
            Column {
                Row(
                    Modifier.fillMaxWidth().clickable { onClick(row) }.padding(vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(
                        Modifier.size(48.dp).clip(CircleShape).background(avatarTone(title)),
                        contentAlignment = Alignment.Center,
                    ) { Text(title.take(1), color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold) }
                    Column(Modifier.weight(1f)) {
                        Text(title, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, letterSpacing = (-0.3).sp)
                        Text(row.optJSONObject("lastMessage")?.optString("body").orEmpty(), color = LocalPalette.current.mute, fontSize = 14.sp, maxLines = 1)
                    }
                }
                Box(Modifier.fillMaxWidth().height(1.dp).background(LocalPalette.current.ink.copy(alpha = 0.08f)))
            }
        }
    }
}

@Composable
internal fun Glyph(icon: Int, label: String, tint: Color = commonsInk(), bg: Color = Color.Transparent, onClick: () -> Unit) {
    Box(
        Modifier.size(40.dp).clip(CircleShape).background(bg).clickable(MutableInteractionSource(), null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(icon), contentDescription = label, tint = tint, modifier = Modifier.size(22.dp))
    }
}

@Composable
private fun Chat(nav: NavHostController, id: String) {
    val context = LocalContext.current
    var messages by remember { mutableStateOf(listOf<JSONObject>()) }
    var text by remember { mutableStateOf("") }
    var meId by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var attach by remember { mutableStateOf(false) }
    var searching by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var communityId by remember { mutableStateOf("") }
    var stickers by remember { mutableStateOf(listOf<JSONObject>()) }
    var stickersOpen by remember { mutableStateOf(false) }
    var replyTo by remember { mutableStateOf<String?>(null) }
    var menuMsg by remember { mutableStateOf<JSONObject?>(null) }
    var roomMenu by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf("") }
    var draft by remember { mutableStateOf("") }
    var ec1On by remember { mutableStateOf(false) }
    var ec1Epoch by remember { mutableStateOf(0) }
    var hits by remember { mutableStateOf<List<JSONObject>?>(null) }
    var recorder by remember { mutableStateOf<MediaRecorder?>(null) }
    var speed by remember { mutableFloatStateOf(1f) }
    var viewer by remember { mutableStateOf<String?>(null) }
    var mediaUrls by remember { mutableStateOf(mapOf<String, String>()) }
    val scope = rememberCoroutineScope()
    val ready = text.isNotBlank()
    val swap = animateFloatAsState(if (ready) 1f else 0f, spring(dampingRatio = 0.72f, stiffness = 420f), label = "send")
    suspend fun reload() {
        messages = withContext(Dispatchers.IO) {
            val rows = context.commonsApp.api.get("/api/v1/rooms/$id/messages").arr("messages")
            if (ec1On && meId.isNotBlank()) runCatching { Ec1Session.open(context, id, meId) }
            Ec1Session.reveal(context, rows, id, ec1Epoch, ec1On)
        }
    }
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            withContext(Dispatchers.IO) {
                val ids = org.json.JSONArray()
                val files = org.json.JSONArray()
                uris.forEach { uri ->
                    val raw = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@forEach
                    val bmp = BitmapFactory.decodeByteArray(raw, 0, raw.size) ?: return@forEach
                    val max = maxOf(bmp.width, bmp.height).toFloat()
                    val scaled = if (max > 1280f) Bitmap.createScaledBitmap(bmp, (bmp.width * 1280f / max).toInt(), (bmp.height * 1280f / max).toInt(), true) else bmp
                    val bytes = ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, 80, it) }.toByteArray()
                    if (ec1On) {
                        val sealed = Ec1Session.sealAndUpload(context, bytes, "image/jpeg", id, ec1Epoch)
                        files.put(sealed)
                        ids.put(sealed.getString("mediaId"))
                    } else ids.put(uploadBytes(context, "image", "image/jpeg", bytes))
                }
                if (ids.length() > 0) {
                    if (ec1On) {
                        val seq = (messages.maxOfOrNull { it.optInt("seq") } ?: 0) + 1
                        Ec1Session.sendPayload(context, id, meId, ec1Epoch, JSONObject().put("t", "image").put("body", "").put("files", files), seq, null, List(ids.length()) { ids.getString(it) })
                    } else {
                        context.commonsApp.api.post(
                            "/api/v1/rooms/$id/messages",
                            JSONObject().put("kind", "image").put("mediaIds", ids).put("body", "").put("clientMsgId", java.util.UUID.randomUUID().toString()),
                        )
                    }
                }
            }
            reload()
            attach = false
        }
    }
    val mic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) recorder = startVoice(context)
    }
    LaunchedEffect(id) {
        val api = context.commonsApp.api
        meId = withContext(Dispatchers.IO) { api.get("/api/v1/me").optJSONObject("identity")?.optString("id").orEmpty() }
        val session = withContext(Dispatchers.IO) { runCatching { Ec1Session.open(context, id, meId) }.getOrDefault(false to 0) }
        ec1On = session.first
        ec1Epoch = session.second
        val chat = withContext(Dispatchers.IO) { api.get("/api/v1/chats").arr("chats").find { it.optString("id") == id } }
        title = chat?.optString("title").orEmpty()
        communityId = chat?.optString("communityId").orEmpty()
        val peerStatus = chat?.optJSONObject("peer")?.optString("statusMessage").orEmpty()
        val memberCount = if (communityId.isBlank()) 0 else withContext(Dispatchers.IO) {
            runCatching { api.get("/api/v1/communities/$communityId/members").arr("members").size }.getOrDefault(0)
        }
        status = when {
            communityId.isNotBlank() && memberCount > 0 -> context.tr("chat.memberCount", memberCount)
            communityId.isNotBlank() -> peerStatus
            peerStatus.isNotBlank() -> peerStatus
            else -> {
                val seen = chat?.optJSONObject("peer")?.optLong("lastSeenAt") ?: 0L
                if (seen > 0L && System.currentTimeMillis() - seen < 300_000L) context.tr("chat.online") else ""
            }
        }
        messages = withContext(Dispatchers.IO) {
            Ec1Session.reveal(context, api.get("/api/v1/rooms/$id/messages").arr("messages"), id, session.second, session.first)
        }
        stickers = withContext(Dispatchers.IO) { loadStickers(context) }
    }
    LaunchedEffect(messages) {
        val ids = messages.flatMap { it.mediaIds() }.distinct()
        mediaUrls = withContext(Dispatchers.IO) {
            ids.associateWith { media ->
                runCatching {
                    val url = context.commonsApp.api.get("/api/v1/media/$media").optString("url")
                    val file = messages.firstNotNullOfOrNull { msg ->
                        msg.optJSONArray("ec1Files")?.let { files ->
                            (0 until files.length()).map { files.getJSONObject(it) }.find { it.optString("mediaId") == media }
                        }
                    }
                    if (file == null || url.isBlank()) url
                    else {
                        val packed = java.net.URL(if (url.startsWith("http")) url else context.commonsApp.api.base + url).readBytes()
                        val plain = Ec1.openFile(packed, file.getString("key"), file.optString("mime").ifBlank { "application/octet-stream" }, "$id|$ec1Epoch")
                        val out = java.io.File(context.cacheDir, "ec1-$media")
                        out.writeBytes(plain)
                        out.toURI().toString()
                    }
                }.getOrDefault("")
            }.filterValues { it.isNotBlank() }
        }
    }
    LaunchedEffect(query) {
        if (query.trim().length < 2) {
            hits = null
            return@LaunchedEffect
        }
        kotlinx.coroutines.delay(250)
        hits = withContext(Dispatchers.IO) {
            runCatching { context.commonsApp.api.get("/api/v1/rooms/$id/search?q=${java.net.URLEncoder.encode(query.trim(), "UTF-8")}").arr("messages") }.getOrNull()
        }
    }
    val shown = hits ?: if (query.isBlank()) messages else messages.filter { it.optString("body").contains(query, ignoreCase = true) }
    Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Glyph(R.drawable.ic_chevron_left, context.tr("common.back")) { nav.popBackStack() }
            if (searching) {
                BasicTextField(
                    query,
                    { query = it },
                    modifier = Modifier.weight(1f),
                    textStyle = TextStyle(fontFamily = commonsSans(), color = commonsInk(), fontSize = 16.sp),
                )
            } else {
                Box(Modifier.size(36.dp).clip(CircleShape).background(avatarTone(title.ifBlank { "C" })), contentAlignment = Alignment.Center) {
                    Text(title.take(1), color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                }
                Column(Modifier.weight(1f)) {
                    Text(title.ifBlank { context.tr("tabs.chats") }, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 16.sp, letterSpacing = (-0.3).sp)
                    if (status.isNotEmpty()) Text(status, color = LocalPalette.current.mute, fontSize = 12.sp, maxLines = 1)
                }
            }
            if (searching) {
                Glyph(R.drawable.ic_plus, context.tr("common.close")) { searching = false; query = "" }
            } else {
                Glyph(R.drawable.ic_search, context.tr("chat.search")) { searching = true }
                Glyph(R.drawable.ic_more, context.tr("common.more")) { roomMenu = true }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(commonsInk().copy(alpha = 0.08f)))
        LazyColumn(Modifier.weight(1f).padding(vertical = 8.dp)) {
            items(shown.size, key = { shown[it].optString("id") }) { index ->
                val msg = shown[index]
                val mine = meId.isNotEmpty() && msg.optString("senderId") == meId
                val prev = shown.getOrNull(index - 1)
                val next = shown.getOrNull(index + 1)
                ChatEntry(
                    msg,
                    mine,
                    start = prev == null || prev.optString("senderId") != msg.optString("senderId"),
                    end = next == null || next.optString("senderId") != msg.optString("senderId"),
                    speed,
                    stickerSrc = { sid -> stickers.find { it.optString("id") == sid }?.optString("src")?.let { src -> if (src.startsWith("http")) src else context.commonsApp.api.base + src } },
                    mediaUrl = { mediaUrls[it] },
                    onOpen = { viewer = it },
                    onSpeed = { speed = it },
                    onLongClick = { menuMsg = msg },
                )
            }
        }
        if (stickersOpen) {
            StickerSheet(stickers, onPick = { sticker ->
                scope.launch {
                    withContext(Dispatchers.IO) {
                        if (ec1On) {
                            val seq = (messages.maxOfOrNull { it.optInt("seq") } ?: 0) + 1
                            Ec1Session.sendPayload(context, id, meId, ec1Epoch, JSONObject().put("t", "sticker").put("body", "").put("stickerId", sticker.getString("id")), seq, null, emptyList())
                        } else {
                            context.commonsApp.api.post(
                                "/api/v1/rooms/$id/messages",
                                JSONObject().put("kind", "sticker").put("stickerId", sticker.getString("id")).put("body", "").put("clientMsgId", java.util.UUID.randomUUID().toString()),
                            )
                        }
                    }
                    stickersOpen = false
                    attach = false
                    reload()
                }
            }, onDismiss = { stickersOpen = false })
        }
        if (attach) {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(R.drawable.ic_image, context.tr("chats.photo")) { photo.launch("image/*") }
                Glyph(R.drawable.ic_sticker, context.tr("chats.sticker")) {
                    scope.launch {
                        if (stickers.isEmpty()) stickers = withContext(Dispatchers.IO) { loadStickers(context) }
                        stickersOpen = true
                    }
                }
                if (communityId.isNotBlank()) {
                    Glyph(R.drawable.ic_poll, context.tr("communities.polls")) { ask = "poll"; draft = "" }
                    Glyph(R.drawable.ic_event, context.tr("communities.events")) { ask = "event"; draft = "" }
                }
            }
        }
        val composerShape = RoundedCornerShape(28.dp)
        Row(
            Modifier.padding(horizontal = 12.dp).navigationBarsPadding().padding(bottom = 10.dp).clip(composerShape).background(commonsGlassFill()).border(1.dp, commonsGlassEdge(), composerShape).padding(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.graphicsLayer { rotationZ = if (attach) 45f else 0f }) {
                Glyph(R.drawable.ic_plus, context.tr("chat.attach")) { attach = !attach }
            }
            Box(Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 10.dp)) {
                if (text.isEmpty()) {
                    Text(context.tr("chat.placeholder"), color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 16.sp)
                }
                BasicTextField(
                    text,
                    { text = it },
                    modifier = Modifier.fillMaxWidth(),
                    textStyle = TextStyle(fontFamily = commonsSans(), color = commonsInk(), fontSize = 16.sp),
                )
            }
            Box(
                Modifier.size(40.dp).clip(CircleShape).background(if (ready) commonsInk() else Color.Transparent).clickable(MutableInteractionSource(), null) {
                    if (!ready) {
                        if (recorder != null) {
                            val rec = recorder
                            recorder = null
                            scope.launch {
                                val bytes = withContext(Dispatchers.IO) { stopVoice(context, rec) }
                                if (bytes != null) withContext(Dispatchers.IO) {
                                    if (ec1On) {
                                        val sealed = Ec1Session.sealAndUpload(context, bytes, "audio/mp4", id, ec1Epoch)
                                        val seq = (messages.maxOfOrNull { it.optInt("seq") } ?: 0) + 1
                                        Ec1Session.sendPayload(context, id, meId, ec1Epoch, JSONObject().put("t", "voice").put("body", "").put("files", org.json.JSONArray().put(sealed)), seq, null, listOf(sealed.getString("mediaId")))
                                    } else sendBytes(context, id, "voice", "audio/mp4", bytes)
                                }
                                reload()
                            }
                        } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                            recorder = startVoice(context)
                        } else {
                            mic.launch(Manifest.permission.RECORD_AUDIO)
                        }
                        return@clickable
                    }
                    val body = text
                    val reply = replyTo
                    text = ""
                    replyTo = null
                    scope.launch {
                        withContext(Dispatchers.IO) {
                            if (ec1On) {
                                val seq = (messages.maxOfOrNull { it.optInt("seq") } ?: 0) + 1
                                Ec1Session.sendText(context, id, meId, ec1Epoch, body, seq, reply)
                            } else {
                                val payload = JSONObject().put("kind", "text").put("body", body).put("clientMsgId", java.util.UUID.randomUUID().toString())
                                if (reply != null) payload.put("replyTo", reply)
                                context.commonsApp.api.post("/api/v1/rooms/$id/messages", payload)
                            }
                        }
                        reload()
                    }
                },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    painterResource(if (swap.value > 0.5f) R.drawable.ic_arrow_up else R.drawable.ic_mic),
                    contentDescription = if (ready) context.tr("common.send") else context.tr("chat.holdToRecord"),
                    tint = if (ready) LocalPalette.current.onInk else commonsInk(),
                    modifier = Modifier.size(20.dp).graphicsLayer {
                        val shownIcon = swap.value
                        scaleX = 0.82f + 0.18f * if (ready) shownIcon else 1f - shownIcon
                        scaleY = scaleX
                    },
                )
            }
        }
        menuMsg?.let { msg ->
            AlertDialog(
                onDismissRequest = { menuMsg = null },
                confirmButton = { TextButton(onClick = { menuMsg = null }) { Text(context.tr("common.close")) } },
                text = {
                    Column {
                        Text(context.tr("chat.reply"), modifier = Modifier.clickable { replyTo = msg.optString("id"); menuMsg = null }.padding(8.dp))
                        Text(context.tr("chat.unsend"), modifier = Modifier.clickable {
                            scope.launch {
                                withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/messages/${msg.getString("id")}", JSONObject().put("action", "recall")) }
                                reload()
                                menuMsg = null
                            }
                        }.padding(8.dp))
                        Text(context.tr("chat.pin"), modifier = Modifier.clickable {
                            scope.launch {
                                withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/messages/${msg.getString("id")}", JSONObject().put("action", "pin")) }
                                menuMsg = null
                            }
                        }.padding(8.dp))
                        Text(context.tr("chat.react"), modifier = Modifier.clickable {
                            scope.launch {
                                withContext(Dispatchers.IO) { context.commonsApp.api.put("/api/v1/messages/${msg.getString("id")}/reactions/${java.net.URLEncoder.encode("👍", "UTF-8")}", JSONObject()) }
                                reload()
                                menuMsg = null
                            }
                        }.padding(8.dp))
                        Text(context.tr("chat.forward"), modifier = Modifier.clickable { ask = "forward:${msg.getString("id")}"; draft = ""; menuMsg = null }.padding(8.dp))
                    }
                },
            )
        }
        if (roomMenu) {
            AlertDialog(
                onDismissRequest = { roomMenu = false },
                confirmButton = { TextButton(onClick = { roomMenu = false }) { Text(context.tr("common.close")) } },
                text = {
                    Column {
                        Text(context.tr("chats.pin"), modifier = Modifier.clickable {
                            scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/rooms/$id/prefs", JSONObject().put("pinned", true)) }; roomMenu = false }
                        }.padding(8.dp))
                        Text(context.tr("chats.mute"), modifier = Modifier.clickable {
                            scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/rooms/$id/prefs", JSONObject().put("notify", false)) }; roomMenu = false }
                        }.padding(8.dp))
                    }
                },
            )
        }
        if (ask.isNotBlank()) {
            AlertDialog(
                onDismissRequest = { ask = "" },
                confirmButton = {
                    TextButton(onClick = {
                        val kind = ask
                        val value = draft
                        ask = ""
                        scope.launch {
                            withContext(Dispatchers.IO) {
                                when {
                                    kind == "poll" -> context.commonsApp.api.post("/api/v1/communities/$communityId/polls", JSONObject().put("question", value).put("options", org.json.JSONArray().put(context.tr("communities.yes")).put(context.tr("communities.no"))).put("roomId", id))
                                    kind == "event" -> context.commonsApp.api.post("/api/v1/communities/$communityId/events", JSONObject().put("title", value).put("place", "").put("body", value).put("startsAt", System.currentTimeMillis() + 86_400_000))
                                    kind.startsWith("forward:") -> context.commonsApp.api.post("/api/v1/messages/${kind.removePrefix("forward:")}", JSONObject().put("action", "forward").put("roomId", value))
                                }
                            }
                            attach = false
                        }
                    }) { Text(context.tr("common.save")) }
                },
                text = { BasicTextField(draft, { draft = it }, textStyle = TextStyle(fontFamily = commonsSans(), color = commonsInk(), fontSize = 16.sp)) },
            )
        }
    }
    viewer?.let { url -> PhotoViewer(url) { viewer = null } }
    }
}

private fun startVoice(context: android.content.Context): MediaRecorder? = runCatching {
    val file = File(context.cacheDir, "voice.m4a")
    MediaRecorder().apply {
        setAudioSource(MediaRecorder.AudioSource.MIC)
        setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        setOutputFile(file.absolutePath)
        prepare()
        start()
    }
}.getOrNull()

private fun stopVoice(context: android.content.Context, rec: MediaRecorder?): ByteArray? {
    runCatching { rec?.stop() }
    runCatching { rec?.release() }
    val file = File(context.cacheDir, "voice.m4a")
    return if (file.exists() && file.length() > 0) file.readBytes() else null
}

private fun loadStickers(context: android.content.Context): List<JSONObject> {
    return context.commonsApp.api.get("/api/v1/stickers").optJSONArray("packs")?.let { packs ->
        buildList {
            for (i in 0 until packs.length()) {
                val items = packs.getJSONObject(i).optJSONArray("stickers") ?: continue
                for (j in 0 until items.length()) add(items.getJSONObject(j))
            }
        }
    } ?: emptyList()
}

private fun uploadBytes(context: android.content.Context, kind: String, mime: String, bytes: ByteArray): String {
    val api = context.commonsApp.api
    val created = api.post("/api/v1/media/uploads", JSONObject().put("kind", kind).put("mime", mime).put("size", bytes.size))
    api.upload(created.getString("uploadUrl"), bytes, mime)
    api.post("/api/v1/media/${created.getString("mediaId")}/complete", JSONObject())
    return created.getString("mediaId")
}

private fun sendBytes(context: android.content.Context, roomId: String, kind: String, mime: String, bytes: ByteArray) {
    val mediaId = uploadBytes(context, kind, mime, bytes)
    context.commonsApp.api.post(
        "/api/v1/rooms/$roomId/messages",
        JSONObject().put("kind", kind).put("mediaIds", org.json.JSONArray().put(mediaId)).put("body", "").put("clientMsgId", java.util.UUID.randomUUID().toString()),
    )
}

@Composable
private fun NewCommunity(nav: NavHostController) {
    val context = LocalContext.current
    var name by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("communities.create"), fontSize = 28.sp, fontFamily = commonsSans())
        BasicTextField(name, { name = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        BasicTextField(description, { description = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        InkButton(onClick = {
            scope.launch {
                val res = withContext(Dispatchers.IO) {
                    context.commonsApp.api.post("/api/v1/communities", JSONObject().put("name", name).put("description", description).put("category", "life"))
                }
                val id = res.optString("communityId")
                if (id.isNotBlank()) nav.navigate("community/$id") else nav.popBackStack()
            }
        }) { Text(context.tr("common.save")) }
    }
}

@Composable
private fun Settings(nav: NavHostController) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var profile by remember { mutableStateOf<JSONObject?>(null) }
    var sessions by remember { mutableStateOf(listOf<JSONObject>()) }
    var blocked by remember { mutableStateOf(listOf<JSONObject>()) }
    var secure by remember { mutableStateOf(context.commonsApp.api.flagSecure) }
    var exported by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var bio by remember { mutableStateOf("") }
    var handle by remember { mutableStateOf("") }
    var theme by remember { mutableStateOf(context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).getString("theme", "system") ?: "system") }
    fun patch(body: JSONObject) {
        scope.launch {
            profile = withContext(Dispatchers.IO) {
                context.commonsApp.api.patch("/api/v1/me", body)
                context.commonsApp.api.get("/api/v1/me").optJSONObject("profile")
            }
        }
    }
    val avatar = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val mediaId = withContext(Dispatchers.IO) {
                val raw = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@withContext ""
                val bmp = BitmapFactory.decodeByteArray(raw, 0, raw.size) ?: return@withContext ""
                val max = maxOf(bmp.width, bmp.height).toFloat()
                val scaled = if (max > 1280f) Bitmap.createScaledBitmap(bmp, (bmp.width * 1280f / max).toInt(), (bmp.height * 1280f / max).toInt(), true) else bmp
                val bytes = ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, 80, it) }.toByteArray()
                uploadBytes(context, "image", "image/jpeg", bytes)
            }
            if (mediaId.isNotBlank()) patch(JSONObject().put("avatarMediaId", mediaId))
        }
    }
    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) {
            profile = context.commonsApp.api.get("/api/v1/me").optJSONObject("profile")
            sessions = runCatching { context.commonsApp.api.get("/api/v1/me/sessions").arr("sessions") }.getOrDefault(emptyList())
            blocked = runCatching { context.commonsApp.api.get("/api/v1/blocks").arr("blocked") }.getOrDefault(emptyList())
        }
        profile?.let {
            name = it.optString("displayName")
            bio = it.optString("bio")
            handle = it.optString("handle")
            context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).edit()
                .putBoolean("notif_push", it.optBoolean("notifPush", true))
                .putBoolean("notif_preview", it.optBoolean("notifPreview", true))
                .apply()
        }
    }
    Column(
        Modifier.fillMaxSize().background(commonsPaper()).verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("me.settings"), fontSize = 28.sp, fontFamily = commonsSans())
        Text(context.tr("me.profile"), fontWeight = FontWeight.Medium)
        profile?.optString("avatarMediaId")?.takeIf { it.isNotBlank() }?.let { id ->
            var avatarUrl by remember(id) { mutableStateOf("") }
            LaunchedEffect(id) {
                avatarUrl = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/media/$id").optString("url") }.getOrDefault("") }
            }
            if (avatarUrl.isNotBlank()) {
                coil.compose.AsyncImage(avatarUrl, contentDescription = context.tr("onboarding.avatar"), modifier = Modifier.size(72.dp).clip(androidx.compose.foundation.shape.CircleShape))
            }
        }
        Text(context.tr("onboarding.avatar"), modifier = Modifier.clickable { avatar.launch("image/*") }, fontFamily = commonsSans())
        Text(context.tr("onboarding.title"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
        BasicTextField(name, { name = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        Text(context.tr("onboarding.bio"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
        BasicTextField(bio, { bio = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        Text(context.tr("me.id"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
        BasicTextField(handle, { handle = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        InkButton(onClick = { patch(JSONObject().put("displayName", name).put("bio", bio).put("handle", handle)) }) { Text(context.tr("common.save")) }
        Text(context.tr("settings.theme"), fontWeight = FontWeight.Medium)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            listOf("light" to "settings.light", "dark" to "settings.dark", "system" to "settings.system").forEach { (value, key) ->
                Text((if (theme == value) "✓ " else "") + context.tr(key), fontFamily = commonsSans(), modifier = Modifier.clickable {
                    theme = value
                    context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).edit().putString("theme", value).apply()
                    patch(JSONObject().put("theme", value))
                    (context as? android.app.Activity)?.recreate()
                })
            }
        }
        Text(context.tr("settings.notifications"), fontWeight = FontWeight.Medium)
        profile?.let { p ->
            listOf("notifPush" to "settings.notifications", "notifPreview" to "settings.previews", "readReceipts" to "settings.readReceipts", "showLastSeen" to "settings.lastSeen").forEach { (key, label) ->
                val on = p.optBoolean(key, true)
                Text((if (on) "✓ " else "○ ") + context.tr(label), modifier = Modifier.clickable {
                    val next = !on
                    if (key == "notifPush" || key == "notifPreview") {
                        context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).edit()
                            .putBoolean(if (key == "notifPush") "notif_push" else "notif_preview", next)
                            .apply()
                    }
                    patch(JSONObject().put(key, next))
                }, fontFamily = commonsSans())
            }
        }
        Text(context.tr("settings.privacy"), fontWeight = FontWeight.Medium)
        profile?.let { p ->
            listOf("findById" to "settings.findById", "findByQr" to "settings.findByQr", "findByLink" to "settings.findByLink").forEach { (key, label) ->
                val on = p.optBoolean(key, true)
                Text((if (on) "✓ " else "○ ") + context.tr(label), modifier = Modifier.clickable { patch(JSONObject().put(key, !on)) }, fontFamily = commonsSans())
            }
        }
        listOf("zh-Hant" to "settings.langZhHant", "en" to "settings.langEn", "ja" to "settings.langJa", "zh-Hans" to "settings.langZhHans", "ko" to "settings.langKo").forEach { (loc, label) ->
            Text(context.tr(label), modifier = Modifier.clickable {
                context.commonsApp.api.locale = loc
                patch(JSONObject().put("locale", loc))
            }, fontFamily = commonsSans())
        }
        Text(context.tr("settings.sessions"), fontWeight = FontWeight.Medium)
        if (sessions.isEmpty()) Text(context.tr("notifications.empty"), fontFamily = commonsSans())
        sessions.forEach { session ->
            Text(
                session.optString("platform") + if (session.optBoolean("current")) " ·" else "",
                modifier = Modifier.clickable {
                    scope.launch {
                        withContext(Dispatchers.IO) { context.commonsApp.api.delete("/api/v1/me/sessions/${session.getString("id")}") }
                        sessions = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/me/sessions").arr("sessions") }
                    }
                },
                fontFamily = commonsSans(),
            )
        }
        Text(context.tr("settings.blocked"), fontWeight = FontWeight.Medium)
        blocked.forEach { person ->
            Text(person.optString("displayName"), modifier = Modifier.clickable {
                scope.launch {
                    withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/blocks", JSONObject().put("identityId", person.getString("identityId")).put("block", false)) }
                    blocked = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/blocks").arr("blocked") }
                }
            }, fontFamily = commonsSans())
        }
        Text(context.tr("settings.export"), modifier = Modifier.clickable {
            scope.launch {
                val data = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/me/export") }
                val file = File(context.cacheDir, "commons-export.json")
                file.writeText(data.toString())
                exported = file.name
            }
        }, fontFamily = commonsSans())
        if (exported.isNotEmpty()) Text(exported, fontFamily = commonsSans())
        Text((if (secure) "✓ " else "○ ") + context.tr("settings.secure"), modifier = Modifier.clickable {
            secure = !secure
            context.commonsApp.api.flagSecure = secure
        }, fontFamily = commonsSans())
        Text(context.tr("settings.deleteAccount"), modifier = Modifier.clickable {
            scope.launch {
                withContext(Dispatchers.IO) { context.commonsApp.api.delete("/api/v1/me", JSONObject().put("confirm", "delete").put("scope", "identity")) }
                context.commonsApp.api.token = null
                context.commonsApp.api.refreshToken = null
                nav.popBackStack()
            }
        }, fontFamily = commonsSans())
        Text(context.tr("settings.terms"), modifier = Modifier.clickable { nav.navigate("legal/terms") })
        Text(context.tr("settings.privacyPolicy"), modifier = Modifier.clickable { nav.navigate("legal/privacy") })
        Text(context.tr("settings.guidelines"), modifier = Modifier.clickable { nav.navigate("legal/guidelines") })
        Text(BuildConfig.VERSION_NAME, fontFamily = commonsSans())
    }
}

@Composable
private fun Notes(nav: NavHostController) {
    val context = LocalContext.current
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    LaunchedEffect(Unit) { items = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/notifications").arr("notifications") } }
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("notifications.title"), fontSize = 28.sp, fontFamily = commonsSans())
        if (items.isEmpty()) Text(context.tr("notifications.empty"))
        items.forEach { Text(it.optString("title") + " " + it.optString("body"), modifier = Modifier.padding(vertical = 6.dp), fontFamily = commonsSans()) }
    }
}

@Composable
private fun Admin(nav: NavHostController) {
    val context = LocalContext.current
    var realm by remember { mutableStateOf("commons") }
    var rows by remember { mutableStateOf(listOf<JSONObject>()) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(realm) {
        rows = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/admin?scope=requests&realm=$realm").arr("requests") }
    }
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("admin.title"), fontSize = 28.sp)
        Row {
            Text(context.tr("splash.word"), modifier = Modifier.clickable { realm = "commons" }.padding(8.dp))
            Text(context.tr("realm.splinklez"), modifier = Modifier.clickable { realm = "splinklez" }.padding(8.dp))
        }
        rows.forEach { row ->
            Text(row.optString("name"))
            InkButton(onClick = {
                scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/moderation?realm=$realm", JSONObject().put("action", "approve").put("requestId", row.optString("id"))) } }
            }) { Text(context.tr("admin.approve")) }
        }
    }
}

@Composable
private fun Legal(nav: NavHostController, doc: String) {
    val context = LocalContext.current
    val title = when (doc) {
        "terms" -> "safety.termsTitle"
        "privacy" -> "safety.privacyTitle"
        else -> "safety.guidelinesTitle"
    }
    val body = when (doc) {
        "terms" -> "safety.termsBody"
        "privacy" -> "safety.privacyBody"
        else -> "safety.guidelinesBody"
    }
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr(title), fontSize = 28.sp, fontFamily = commonsSans())
        Text(context.tr(body), fontFamily = commonsSans())
    }
}

@Composable
private fun Add(nav: NavHostController, token: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("friends.add"), fontSize = 28.sp, fontFamily = commonsSans())
        InkButton(onClick = {
            scope.launch {
                withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("inviteToken", token)) }
                nav.navigate("home")
            }
        }) { Text(context.tr("friends.accept")) }
    }
}
