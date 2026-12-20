package cc.huhm.commons

import android.Manifest
import android.content.ContentValues
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaRecorder
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.TextButton
import androidx.core.content.ContextCompat
import java.io.ByteArrayOutputStream
import java.io.File
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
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
import androidx.compose.foundation.lazy.itemsIndexed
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
import androidx.compose.material3.ripple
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
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt


@Composable
fun CommonsNav(link: String?) {
    val nav = rememberNavController()
    NavHost(
        nav,
        startDestination = "boot",
        enterTransition = { fadeIn(tween(180)) + slideInHorizontally(tween(180)) { it / 16 } },
        exitTransition = { fadeOut(tween(180)) + slideOutHorizontally(tween(180)) { -it / 16 } },
        popEnterTransition = { fadeIn(tween(180)) + slideInHorizontally(tween(180)) { -it / 16 } },
        popExitTransition = { fadeOut(tween(180)) + slideOutHorizontally(tween(180)) { it / 16 } },
    ) {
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
    val activity = context as? ComponentActivity
    val homeModel: HomeViewModel? = if (activity != null) viewModel(viewModelStoreOwner = activity) else null
    val alpha = remember { Animatable(0f) }
    val shift = remember { Animatable(12f) }
    val ease = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    LaunchedEffect(Unit) {
        val reduced = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        val splashMs = if (api.token.isNullOrBlank()) 640 else 220
        if (reduced) {
            alpha.snapTo(1f)
            shift.snapTo(0f)
        } else {
            launch {
                alpha.animateTo(1f, tween(splashMs, easing = ease))
            }
            launch {
                shift.animateTo(0f, tween(splashMs, easing = ease))
            }
        }
        val dest = if (api.token.isNullOrBlank()) {
            "sign"
        } else {
            val meResult = runCatching { withContext(Dispatchers.IO) { api.get("/api/v1/me") } }
            val me = meResult.getOrNull()
            if (me != null) {
                homeModel?.seedMe(me)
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
    Box(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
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
            Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(28.dp),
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
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(t("onboarding.title"), fontFamily = commonsSans(), fontSize = 28.sp)
        Text(t("onboarding.rules"), fontFamily = commonsSans())
        Field(name, { name = it }, t("onboarding.displayName"))
        Field(handle, { handle = it }, t("onboarding.handle"))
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
    val api = context.commonsApp.api
    val activity = context as? ComponentActivity
    val model: HomeViewModel = if (activity != null) viewModel(viewModelStoreOwner = activity) else viewModel()
    val pager = rememberPagerState { 5 }
    val scope = rememberCoroutineScope()
    var handle by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var barProgress by remember { mutableStateOf<Float?>(null) }
    var pagerScroll by remember { mutableStateOf<Job?>(null) }
    var skipEmptyDiscover by remember { mutableStateOf(true) }
    val labels = remember(Locale.getDefault().toLanguageTag()) {
        listOf("tabs.chats", "tabs.friends", "tabs.communities", "tabs.discover", "tabs.me").map { context.tr(it) }
    }
    val notifyPerm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    fun scrollPager(block: suspend () -> Unit) {
        pagerScroll?.cancel()
        pagerScroll = scope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
        }
    }
    LaunchedEffect(Unit) {
        if (android.os.Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notifyPerm.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    LaunchedEffect(Unit) { model.load(api) }
    LaunchedEffect(Unit) {
        while (true) {
            kotlinx.coroutines.delay(20_000)
            model.refreshChats(api)
        }
    }
    LaunchedEffect(query) {
        if (query.isEmpty() && skipEmptyDiscover) {
            skipEmptyDiscover = false
            return@LaunchedEffect
        }
        skipEmptyDiscover = false
        kotlinx.coroutines.delay(250)
        model.searchDiscover(api, query)
    }
    Box(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding()) {
        HorizontalPager(pager, Modifier.fillMaxSize().padding(bottom = 104.dp), beyondViewportPageCount = 1) { page ->
            when (page) {
                0 -> ChatsPane(model.chats, model.loading) {
                    val id = it.optString("id")
                    if (id.isNotBlank()) nav.navigate("chat/$id")
                }
                1 -> FriendsPane(
                    handle = handle,
                    onHandle = { handle = it },
                    friends = model.friends,
                    requests = model.requests,
                    people = model.people,
                    onAdd = {
                        val to = handle.trim()
                        if (to.isBlank()) return@FriendsPane
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { api.post("/api/v1/friends/requests", JSONObject().put("toHandle", to)) } }
                            handle = ""
                            model.refreshFriends(api)
                        }
                    },
                    onScan = { nav.navigate("scan") },
                    onMyQr = { nav.navigate("myqr") },
                    onAccept = { id ->
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { api.post("/api/v1/friends/requests/$id/accept") } }
                            model.refreshFriends(api)
                        }
                    },
                    onDecline = { id ->
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { api.post("/api/v1/friends/requests/$id/decline") } }
                            model.refreshFriends(api)
                        }
                    },
                    onCancel = { id ->
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { api.post("/api/v1/friends/requests/$id/cancel") } }
                            model.refreshFriends(api)
                        }
                    },
                    onAddPerson = { personHandle ->
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { api.post("/api/v1/friends/requests", JSONObject().put("toHandle", personHandle)) } }
                            model.refreshFriends(api)
                        }
                    },
                    onOpenFriend = { friend ->
                        scope.launch {
                            val room = withContext(Dispatchers.IO) {
                                runCatching { api.post("/api/v1/chats/dm", JSONObject().put("identityId", friend.getString("identityId"))) }.getOrNull()
                            } ?: return@launch
                            val roomId = room.optString("roomId")
                            if (roomId.isNotBlank()) nav.navigate("chat/$roomId")
                        }
                    },
                    onBlock = { friend ->
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { api.post("/api/v1/blocks", JSONObject().put("identityId", friend.getString("identityId")).put("block", true)) } }
                            model.refreshFriends(api)
                        }
                    },
                )
                2 -> CommunitiesPane(model.communities, onCreate = { nav.navigate("new") }, onOpen = {
                    val id = it.optString("id")
                    if (id.isNotBlank()) nav.navigate("community/$id")
                })
                3 -> DiscoverPane(query, { query = it }, model.discover, model.people, model.discovering, onOpen = {
                    val id = it.optString("id")
                    if (id.isNotBlank()) nav.navigate("community/$id")
                })
                else -> MePane(model.me, nav)
            }
        }
        GlassTabBar(
            labels = labels,
            index = pager.currentPage,
            progressProvider = { barProgress ?: (pager.currentPage + pager.currentPageOffsetFraction) },
            onSelect = { i ->
                barProgress = null
                haptic(view)
                scrollPager { pager.animateScrollToPage(i.coerceIn(0, 4)) }
            },
            onProgress = { p ->
                barProgress = p
                scrollPager {
                    val clamped = p.coerceIn(0f, 4f)
                    val page = clamped.roundToInt().coerceIn(0, 4)
                    val frac = (clamped - page).coerceIn(-0.5f, 0.5f)
                    pager.scrollToPage(page, frac)
                }
            },
            modifier = Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp, vertical = 8.dp).navigationBarsPadding().fillMaxWidth(),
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
private fun ChatsPane(chats: List<JSONObject>, loading: Boolean, onClick: (JSONObject) -> Unit) {
    val context = LocalContext.current
    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        item {
            Text(context.tr("tabs.chats"), fontSize = 32.sp, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, letterSpacing = (-0.6).sp, modifier = Modifier.padding(top = 12.dp, bottom = 12.dp))
        }
        if (chats.isEmpty()) {
            item {
                EmptyCard(
                    context.tr("chats.emptyTitle"),
                    if (loading) context.tr("common.loading") else context.tr("chats.emptyBody"),
                )
            }
        }
        itemsIndexed(chats, key = { i, row -> row.optString("id").ifBlank { "chat-$i" } }) { _, row ->
            val title = row.optString("title").ifBlank { row.optString("name") }
            val preview = row.optJSONObject("lastMessage")?.optString("body").orEmpty()
            Row(
                Modifier.fillMaxWidth().clickable { onClick(row) }.padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                AvatarFace(title, row.optString("avatarMediaId").ifBlank { row.optJSONObject("peer")?.optString("avatarMediaId") }, 48.dp)
                Column(Modifier.weight(1f)) {
                    Text(title, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, letterSpacing = (-0.3).sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(preview, color = LocalPalette.current.mute, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (row.optInt("unread") > 0) {
                    Box(Modifier.clip(RoundedCornerShape(999.dp)).background(commonsInk()).padding(horizontal = 7.dp, vertical = 2.dp)) {
                        Text(row.optInt("unread").toString(), color = LocalPalette.current.onInk, fontSize = 11.sp, fontFamily = commonsSans())
                    }
                }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(LocalPalette.current.ink.copy(alpha = 0.08f)))
        }
    }
}

@Composable
private fun FriendsPane(
    handle: String,
    onHandle: (String) -> Unit,
    friends: List<JSONObject>,
    requests: List<JSONObject>,
    people: List<JSONObject>,
    onAdd: () -> Unit,
    onScan: () -> Unit,
    onMyQr: () -> Unit,
    onAccept: (String) -> Unit,
    onDecline: (String) -> Unit,
    onCancel: (String) -> Unit,
    onAddPerson: (String) -> Unit,
    onOpenFriend: (JSONObject) -> Unit,
    onBlock: (JSONObject) -> Unit,
) {
    val context = LocalContext.current
    val incoming = requests.filter { it.optBoolean("incoming") }
    val outgoing = requests.filter { !it.optBoolean("incoming") }
    val visible = friends.filter { !it.optBoolean("hidden") }
    LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item(key = "friends-title") {
            Text(context.tr("tabs.friends"), fontSize = 32.sp, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, letterSpacing = (-0.6).sp)
        }
        item(key = "friends-add") {
            SurfaceCard {
                Field(handle, onHandle, context.tr("friends.byId"))
                Spacer(Modifier.height(10.dp))
                InkButton(onClick = onAdd, modifier = Modifier.fillMaxWidth()) { Text(context.tr("friends.add")) }
            }
        }
        item(key = "friends-qr") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Pill(context.tr("friends.scan"), onScan)
                Pill(context.tr("friends.myQr"), onMyQr)
            }
        }
        if (incoming.isNotEmpty()) {
            item(key = "friends-incoming-label") { SectionLabel(context.tr("friends.incoming")) }
            itemsIndexed(incoming, key = { i, req -> "in-" + req.optString("id").ifBlank { "$i" } }) { _, req ->
                SurfaceCard {
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AvatarFace(req.optString("fromName"), null, 40.dp)
                        Text(req.optString("fromName"), modifier = Modifier.weight(1f), fontFamily = commonsSans(), fontWeight = FontWeight.Medium)
                        Pill(context.tr("friends.accept"), { req.optString("id").takeIf { it.isNotBlank() }?.let(onAccept) }, filled = true)
                        Pill(context.tr("friends.decline"), { req.optString("id").takeIf { it.isNotBlank() }?.let(onDecline) })
                    }
                }
            }
        }
        if (outgoing.isNotEmpty()) {
            item(key = "friends-outgoing-label") { SectionLabel(context.tr("friends.outgoing")) }
            itemsIndexed(outgoing, key = { i, req -> "out-" + req.optString("id").ifBlank { "$i" } }) { _, req ->
                SurfaceCard {
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(req.optString("toName"), modifier = Modifier.weight(1f), fontFamily = commonsSans())
                        Pill(context.tr("friends.cancelRequest"), { req.optString("id").takeIf { it.isNotBlank() }?.let(onCancel) })
                    }
                }
            }
        }
        item(key = "friends-list-label") { SectionLabel(context.tr("tabs.friends")) }
        if (visible.isEmpty()) {
            item(key = "friends-empty") { EmptyCard(context.tr("friends.emptyTitle"), context.tr("friends.emptyBody")) }
        } else {
            itemsIndexed(visible, key = { i, friend ->
                "friend-" + friend.optString("id").ifBlank { friend.optString("identityId") }.ifBlank { "$i" }
            }) { _, friend ->
                SurfaceCard {
                    val name = friend.optString("nickname").ifBlank { friend.optString("displayName") }
                    Row(
                        Modifier.fillMaxWidth().clickable { onOpenFriend(friend) }.padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        AvatarFace(name, friend.optString("avatarMediaId"), 44.dp)
                        Column(Modifier.weight(1f)) {
                            Text(name, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                            Text("@" + friend.optString("handle"), color = LocalPalette.current.mute, fontSize = 13.sp, fontFamily = commonsSans())
                        }
                        Text(
                            context.tr("friends.block"),
                            color = LocalPalette.current.mute,
                            fontSize = 12.sp,
                            fontFamily = commonsSans(),
                            modifier = Modifier.clickable { onBlock(friend) }.padding(6.dp),
                        )
                    }
                }
            }
        }
        if (people.isNotEmpty()) {
            item(key = "friends-recs-label") { SectionLabel(context.tr("friends.recommendations")) }
            itemsIndexed(people, key = { i, person ->
                "person-" + person.optString("id").ifBlank { person.optString("identityId") }.ifBlank { person.optString("handle") }.ifBlank { "$i" }
            }) { _, person ->
                SurfaceCard {
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        AvatarFace(person.optString("displayName"), person.optString("avatarMediaId"), 40.dp)
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(person.optString("displayName"), fontFamily = commonsSans(), fontWeight = FontWeight.Medium)
                                OfficialMark(person)
                            }
                            Text("@" + person.optString("handle"), color = LocalPalette.current.mute, fontSize = 13.sp, fontFamily = commonsSans())
                        }
                        Pill(context.tr("friends.add"), { onAddPerson(person.optString("handle")) })
                    }
                }
            }
        }
    }
}

@Composable
private fun CommunitiesPane(communities: List<JSONObject>, onCreate: () -> Unit, onOpen: (JSONObject) -> Unit) {
    val context = LocalContext.current
    LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item(key = "communities-header") {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(context.tr("tabs.communities"), fontSize = 32.sp, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, letterSpacing = (-0.6).sp)
                Pill(context.tr("communities.create"), onCreate, filled = true)
            }
        }
        if (communities.isEmpty()) {
            item(key = "communities-empty") { EmptyCard(context.tr("communities.emptyTitle"), context.tr("communities.emptyBody")) }
        }
        itemsIndexed(communities, key = { i, c -> c.optString("id").ifBlank { "community-$i" } }) { _, c ->
            SurfaceCard(Modifier.clickable { onOpen(c) }) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    AvatarFace(c.optString("name"), c.optString("avatarMediaId"), 48.dp)
                    Column(Modifier.weight(1f)) {
                        Text(c.optString("name"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                        val meta = listOfNotNull(
                            c.optString("description").takeIf { it.isNotBlank() },
                            c.optInt("members").takeIf { it > 0 }?.let { context.tr("chat.memberCount", it) },
                        ).joinToString(" · ")
                        if (meta.isNotBlank()) Text(meta, color = LocalPalette.current.mute, fontSize = 13.sp, fontFamily = commonsSans(), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

@Composable
private fun DiscoverPane(query: String, onQuery: (String) -> Unit, discover: List<JSONObject>, people: List<JSONObject>, discovering: Boolean, onOpen: (JSONObject) -> Unit) {
    val context = LocalContext.current
    val searching = query.isNotBlank()
    val noResults = searching && !discovering && discover.isEmpty() && people.isEmpty()
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Text(
            context.tr("tabs.discover"),
            fontSize = 32.sp,
            fontFamily = commonsSans(),
            fontWeight = FontWeight.SemiBold,
            letterSpacing = (-0.6).sp,
            modifier = Modifier.padding(top = 12.dp, bottom = 12.dp),
        )
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(commonsSurface()).padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(painterResource(R.drawable.ic_search), contentDescription = context.tr("discover.search"), tint = LocalPalette.current.mute, modifier = Modifier.size(18.dp))
            Box(Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 10.dp)) {
                if (query.isEmpty()) Text(context.tr("discover.search"), color = LocalPalette.current.mute, fontFamily = commonsSans())
                BasicTextField(query, onQuery, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth())
            }
            if (discovering) {
                CircularProgressIndicator(Modifier.size(16.dp).padding(end = 4.dp), color = commonsInk(), strokeWidth = 2.dp)
            }
            if (query.isNotEmpty()) Glyph(R.drawable.ic_close, context.tr("common.close")) { onQuery("") }
        }
        LazyColumn(Modifier.weight(1f).padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (noResults) {
            item(key = "discover-search-empty") { EmptyCard("", context.tr("discover.empty")) }
        } else {
        item(key = "discover-trending-label") { SectionLabel(context.tr("discover.trending")) }
        if (discover.isEmpty() && !discovering) {
            item(key = "discover-empty") { EmptyCard("", context.tr("discover.empty")) }
        }
        itemsIndexed(discover, key = { i, c -> c.optString("id").ifBlank { "discover-$i" } }) { _, c ->
            SurfaceCard(Modifier.clickable { onOpen(c) }) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    AvatarFace(c.optString("name"), c.optString("avatarMediaId"), 44.dp)
                    Column(Modifier.weight(1f)) {
                        Text(c.optString("name"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                        val meta = listOfNotNull(
                            c.optString("description").takeIf { it.isNotBlank() },
                            c.optInt("members").takeIf { it > 0 }?.let { context.tr("chat.memberCount", it) },
                        ).joinToString(" · ")
                        if (meta.isNotBlank()) Text(meta, color = LocalPalette.current.mute, fontSize = 13.sp, fontFamily = commonsSans(), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        if (people.isNotEmpty() || !searching) {
        item(key = "discover-people-label") { SectionLabel(context.tr("discover.people")) }
        itemsIndexed(people, key = { i, person ->
            person.optString("id").ifBlank { person.optString("identityId") }.ifBlank { person.optString("handle") }.ifBlank { "discover-person-$i" }
        }) { _, person ->
            SurfaceCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    AvatarFace(person.optString("displayName"), person.optString("avatarMediaId"), 44.dp)
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(person.optString("displayName"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                            OfficialMark(person)
                        }
                        Text("@" + person.optString("handle"), color = LocalPalette.current.mute, fontSize = 13.sp, fontFamily = commonsSans())
                    }
                }
            }
        }
        }
        }
        }
    }
}

@Composable
private fun MePane(me: JSONObject?, nav: NavHostController) {
    val context = LocalContext.current
    val profile = me?.optJSONObject("profile")
    val name = profile?.optString("displayName").orEmpty().ifBlank { context.tr("tabs.me") }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(context.tr("tabs.me"), fontSize = 32.sp, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, letterSpacing = (-0.6).sp)
        SurfaceCard {
            Row(
                Modifier.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                AvatarFace(name, profile?.optString("avatarMediaId"), 72.dp)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(name, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 22.sp, letterSpacing = (-0.4).sp, color = commonsInk())
                        OfficialMark(profile ?: me)
                    }
                    val handle = profile?.optString("handle").orEmpty()
                    if (handle.isNotBlank()) {
                        Text("@" + handle, color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 14.sp)
                    }
                    val bio = profile?.optString("bio").orEmpty()
                    if (bio.isNotBlank()) {
                        Text(bio, fontFamily = commonsSans(), fontSize = 14.sp, color = commonsInk().copy(alpha = 0.78f), lineHeight = 20.sp)
                    }
                }
            }
        }
        SurfaceCard {
            MenuRow(R.drawable.ic_settings, context.tr("me.settings")) { nav.navigate("settings") }
            Hairline()
            MenuRow(R.drawable.ic_bell, context.tr("me.notifications")) { nav.navigate("notifications") }
            if (me?.optBoolean("admin") == true) {
                Hairline()
                MenuRow(R.drawable.ic_gauge, context.tr("admin.title")) { nav.navigate("admin") }
            }
        }
    }
}

@Composable
internal fun Glyph(icon: Int, label: String, tint: Color = commonsInk(), bg: Color = Color.Transparent, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Box(
        Modifier
            .size(40.dp)
            .graphicsLayer {
                val scale = if (pressed) 0.94f else 1f
                scaleX = scale
                scaleY = scale
                alpha = if (pressed) 0.88f else 1f
            }
            .clip(CircleShape)
            .background(bg)
            .clickable(interaction, ripple(bounded = false), onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(icon), contentDescription = label, tint = tint, modifier = Modifier.size(22.dp))
    }
}

@Composable
internal fun SurfaceCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .background(commonsSurface())
            .padding(14.dp),
    ) { content() }
}

@Composable
internal fun EmptyCard(title: String, body: String) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(commonsSurface()).padding(22.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (title.isNotBlank()) Text(title, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 18.sp)
        Text(body, fontFamily = commonsSans(), color = LocalPalette.current.mute, fontSize = 14.sp)
    }
}

@Composable
internal fun Field(value: String, onValue: (String) -> Unit, placeholder: String) {
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(commonsSurface()).border(1.dp, LocalPalette.current.ink.copy(alpha = 0.06f), RoundedCornerShape(18.dp)).padding(12.dp)) {
        if (value.isEmpty()) Text(placeholder, color = LocalPalette.current.mute, fontFamily = commonsSans())
        BasicTextField(value, onValue, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth())
    }
}

@Composable
internal fun Pill(label: String, onClick: () -> Unit, filled: Boolean = false) {
    val palette = LocalPalette.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Text(
        label,
        modifier = Modifier
            .graphicsLayer {
                val scale = if (pressed) 0.97f else 1f
                scaleX = scale
                scaleY = scale
                alpha = if (pressed) 0.9f else 1f
            }
            .clip(RoundedCornerShape(999.dp))
            .background(if (filled) palette.ink else palette.ink.copy(alpha = if (palette.dark) 0.10f else 0.06f))
            .border(1.dp, palette.ink.copy(alpha = if (filled) 0.08f else if (palette.dark) 0.20f else 0.14f), RoundedCornerShape(999.dp))
            .clickable(interaction, ripple(), onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        color = if (filled) palette.onInk else palette.ink,
        fontFamily = commonsSans(),
        fontSize = 13.sp,
        fontWeight = FontWeight.Medium,
    )
}

@Composable
internal fun SectionLabel(title: String) {
    Text(title, fontWeight = FontWeight.SemiBold, fontFamily = commonsSans(), fontSize = 15.sp, color = LocalPalette.current.mute, modifier = Modifier.padding(top = 4.dp))
}

@Composable
internal fun Hairline() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(LocalPalette.current.ink.copy(alpha = 0.08f)))
}

@Composable
internal fun AvatarFace(name: String, mediaId: String?, size: androidx.compose.ui.unit.Dp) {
    val context = LocalContext.current
    var url by remember(mediaId) { mutableStateOf("") }
    LaunchedEffect(mediaId) {
        url = if (mediaId.isNullOrBlank()) "" else withContext(Dispatchers.IO) {
            runCatching { context.commonsApp.api.get("/api/v1/media/$mediaId").optString("url") }.getOrDefault("")
        }
    }
    val resolved = when {
        url.startsWith("http") || url.startsWith("file") -> url
        url.isNotBlank() -> context.commonsApp.api.base + url
        else -> ""
    }
    Box(Modifier.size(size).clip(CircleShape).background(avatarTone(name.ifBlank { "?" })), contentAlignment = Alignment.Center) {
        if (resolved.isNotBlank()) {
            coil.compose.AsyncImage(resolved, contentDescription = name, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            Text(name.take(1).ifBlank { "?" }, color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun OfficialMark(obj: JSONObject?) {
    if (obj == null) return
    val on = obj.optBoolean("official") || obj.optBoolean("genesis") || obj.optBoolean("verified") ||
        obj.optString("badge").isNotBlank() || obj.optJSONObject("official") != null
    if (!on) return
    Box(Modifier.size(16.dp).clip(CircleShape).background(commonsInk()), contentAlignment = Alignment.Center) {
        Text("✓", color = LocalPalette.current.onInk, fontSize = 10.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun MenuRow(icon: Int, label: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(painterResource(icon), contentDescription = label, tint = commonsInk(), modifier = Modifier.size(20.dp))
        Text(label, modifier = Modifier.weight(1f), fontFamily = commonsSans(), fontWeight = FontWeight.Medium)
        Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = label, tint = LocalPalette.current.mute, modifier = Modifier.size(18.dp))
    }
}

@Composable
internal fun TopBar(title: String, onBack: () -> Unit, trailing: (@Composable () -> Unit)? = null) {
    val context = LocalContext.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Glyph(R.drawable.ic_chevron_left, context.tr("common.back"), onClick = onBack)
        Text(title, modifier = Modifier.weight(1f), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 22.sp, letterSpacing = (-0.4).sp)
        trailing?.invoke()
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onChecked: (Boolean) -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().clickable { onChecked(!checked) }.padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, modifier = Modifier.weight(1f), fontFamily = commonsSans())
        Switch(
            checked = checked,
            onCheckedChange = onChecked,
            colors = SwitchDefaults.colors(
                checkedThumbColor = if (palette.dark) palette.paper else palette.onInk,
                checkedTrackColor = if (palette.dark) palette.ink.copy(alpha = 0.78f) else palette.ink,
                checkedBorderColor = Color.Transparent,
                uncheckedThumbColor = if (palette.dark) palette.ink.copy(alpha = 0.82f) else palette.mute,
                uncheckedTrackColor = palette.ink.copy(alpha = if (palette.dark) 0.14f else 0.10f),
                uncheckedBorderColor = palette.ink.copy(alpha = if (palette.dark) 0.22f else 0.14f),
            ),
        )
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
            items(shown.size, key = { i -> shown[i].optString("id").ifBlank { "msg-$i" } }) { index ->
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
            val sendInteraction = remember { MutableInteractionSource() }
            Box(
                Modifier.size(40.dp).clip(CircleShape).background(if (ready) commonsInk() else Color.Transparent).clickable(sendInteraction, ripple(bounded = false)) {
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

private fun saveExport(context: android.content.Context, json: String): Boolean {
    val name = "commons-export.json"
    val bytes = json.toByteArray()
    val publicSaved = if (Build.VERSION.SDK_INT >= 29) {
        runCatching {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, "application/json")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("insert")
            resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: error("write")
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            true
        }.getOrDefault(false)
    } else {
        runCatching {
            @Suppress("DEPRECATION")
            val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            if (!dir.exists()) dir.mkdirs()
            File(dir, name).writeBytes(bytes)
            true
        }.getOrDefault(false)
    }
    if (publicSaved) return true
    return runCatching {
        val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.cacheDir
        File(dir, name).writeBytes(bytes)
        true
    }.getOrDefault(false)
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
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(context.tr("communities.create"), { nav.popBackStack() })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SurfaceCard {
                Field(name, { name = it }, context.tr("communities.name"))
                Spacer(Modifier.height(10.dp))
                Field(description, { description = it }, context.tr("communities.description"))
            }
            InkButton(onClick = {
                scope.launch {
                    val res = withContext(Dispatchers.IO) {
                        runCatching {
                            context.commonsApp.api.post("/api/v1/communities", JSONObject().put("name", name).put("description", description).put("category", "life"))
                        }.getOrNull()
                    } ?: return@launch
                    val id = res.optString("communityId")
                    if (id.isNotBlank()) nav.navigate("community/$id") else nav.popBackStack()
                }
            }, modifier = Modifier.fillMaxWidth()) { Text(context.tr("common.save")) }
        }
    }
}

@Composable
private fun Settings(nav: NavHostController) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val activity = context as? ComponentActivity
    val home: HomeViewModel? = if (activity != null) viewModel(viewModelStoreOwner = activity) else null
    val seeded = home?.me?.optJSONObject("profile")
    var profile by remember { mutableStateOf(seeded) }
    var sessions by remember { mutableStateOf(listOf<JSONObject>()) }
    var blocked by remember { mutableStateOf(listOf<JSONObject>()) }
    var loadingSessions by remember { mutableStateOf(true) }
    var loadingBlocked by remember { mutableStateOf(true) }
    var secure by remember { mutableStateOf(context.commonsApp.api.flagSecure) }
    var exported by remember { mutableStateOf("") }
    var exporting by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf(seeded?.optString("displayName").orEmpty()) }
    var bio by remember { mutableStateOf(seeded?.optString("bio").orEmpty()) }
    var handle by remember { mutableStateOf(seeded?.optString("handle").orEmpty()) }
    var theme by remember { mutableStateOf(context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).getString("theme", "system") ?: "system") }
    var saved by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    fun patch(body: JSONObject) {
        val previous = profile
        profile?.let { current ->
            val next = JSONObject(current.toString())
            val keys = body.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                next.put(key, body.opt(key))
            }
            profile = next
        }
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    context.commonsApp.api.patch("/api/v1/me", body)
                    context.commonsApp.api.get("/api/v1/me").optJSONObject("profile")
                }
            }
            val updated = result.getOrNull()
            if (updated != null) profile = updated
            else if (result.isFailure) profile = previous
            home?.refreshMe(context.commonsApp.api)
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
        val api = context.commonsApp.api
        val meDeferred = async(Dispatchers.IO) { runCatching { api.get("/api/v1/me").optJSONObject("profile") }.getOrNull() }
        val sessionsDeferred = async(Dispatchers.IO) { runCatching { api.get("/api/v1/me/sessions").arr("sessions") }.getOrDefault(emptyList()) }
        val blockedDeferred = async(Dispatchers.IO) { runCatching { api.get("/api/v1/blocks").arr("blocked") }.getOrDefault(emptyList()) }
        launch {
            val nextProfile = meDeferred.await()
            if (nextProfile != null) {
                profile = nextProfile
                name = nextProfile.optString("displayName")
                bio = nextProfile.optString("bio")
                handle = nextProfile.optString("handle")
                context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).edit()
                    .putBoolean("notif_push", nextProfile.optBoolean("notifPush", true))
                    .putBoolean("notif_preview", nextProfile.optBoolean("notifPreview", true))
                    .apply()
            }
        }
        launch {
            sessions = sessionsDeferred.await()
            loadingSessions = false
        }
        blocked = blockedDeferred.await()
        loadingBlocked = false
    }
    val locale = context.commonsApp.api.locale.ifBlank { java.util.Locale.getDefault().toLanguageTag() }
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(context.tr("me.settings"), { nav.popBackStack() })
        Column(
            Modifier.fillMaxSize().clipToBounds().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SectionLabel(context.tr("me.profile"))
            SurfaceCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    AvatarFace(name.ifBlank { context.tr("tabs.me") }, profile?.optString("avatarMediaId"), 64.dp)
                    Pill(context.tr("onboarding.avatar"), { avatar.launch("image/*") })
                }
                Spacer(Modifier.height(12.dp))
                Text(context.tr("onboarding.displayName"), fontFamily = commonsSans(), color = LocalPalette.current.mute, fontSize = 13.sp)
                Field(name, { name = it }, context.tr("onboarding.displayName"))
                Spacer(Modifier.height(8.dp))
                Text(context.tr("onboarding.bio"), fontFamily = commonsSans(), color = LocalPalette.current.mute, fontSize = 13.sp)
                Field(bio, { bio = it }, context.tr("onboarding.bio"))
                Spacer(Modifier.height(8.dp))
                Text(context.tr("me.id"), fontFamily = commonsSans(), color = LocalPalette.current.mute, fontSize = 13.sp)
                Field(handle, { handle = it }, context.tr("me.id"))
                Spacer(Modifier.height(12.dp))
                InkButton(onClick = {
                    patch(JSONObject().put("displayName", name).put("bio", bio).put("handle", handle))
                    saved = true
                }, modifier = Modifier.fillMaxWidth()) { Text(context.tr("common.save")) }
                if (saved) Text(context.tr("common.done"), color = LocalPalette.current.mute, fontFamily = commonsSans(), modifier = Modifier.padding(top = 8.dp))
            }
            SectionLabel(context.tr("settings.theme"))
            SurfaceCard {
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(999.dp)).background(commonsPaper()).padding(4.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    listOf("light" to "settings.light", "dark" to "settings.dark", "system" to "settings.system").forEach { (value, key) ->
                        val on = theme == value
                        Text(
                            context.tr(key),
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(999.dp))
                                .background(if (on) commonsInk() else Color.Transparent)
                                .clickable {
                                    theme = value
                                    context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).edit().putString("theme", value).apply()
                                    patch(JSONObject().put("theme", value))
                                    (context as? android.app.Activity)?.recreate()
                                }
                                .padding(vertical = 10.dp),
                            color = if (on) LocalPalette.current.onInk else commonsInk(),
                            fontFamily = commonsSans(),
                            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium,
                            fontSize = 13.sp,
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        )
                    }
                }
            }
            SectionLabel(context.tr("settings.notifications"))
            SurfaceCard {
                profile?.let { p ->
                    ToggleRow(context.tr("settings.notifications"), p.optBoolean("notifPush", true)) { next ->
                        context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).edit().putBoolean("notif_push", next).apply()
                        patch(JSONObject().put("notifPush", next))
                    }
                    Hairline()
                    ToggleRow(context.tr("settings.previews"), p.optBoolean("notifPreview", true)) { next ->
                        context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).edit().putBoolean("notif_preview", next).apply()
                        patch(JSONObject().put("notifPreview", next))
                    }
                    Hairline()
                    ToggleRow(context.tr("settings.readReceipts"), p.optBoolean("readReceipts", true)) { patch(JSONObject().put("readReceipts", it)) }
                    Hairline()
                    ToggleRow(context.tr("settings.lastSeen"), p.optBoolean("showLastSeen", true)) { patch(JSONObject().put("showLastSeen", it)) }
                }
            }
            SectionLabel(context.tr("settings.privacy"))
            SurfaceCard {
                profile?.let { p ->
                    ToggleRow(context.tr("settings.findById"), p.optBoolean("findById", true)) { patch(JSONObject().put("findById", it)) }
                    Hairline()
                    ToggleRow(context.tr("settings.findByQr"), p.optBoolean("findByQr", true)) { patch(JSONObject().put("findByQr", it)) }
                    Hairline()
                    ToggleRow(context.tr("settings.findByLink"), p.optBoolean("findByLink", true)) { patch(JSONObject().put("findByLink", it)) }
                }
            }
            SectionLabel(context.tr("settings.language"))
            SurfaceCard {
                listOf("zh-Hant" to "settings.langZhHant", "en" to "settings.langEn", "ja" to "settings.langJa", "zh-Hans" to "settings.langZhHans", "ko" to "settings.langKo").forEachIndexed { i, (loc, label) ->
                    if (i > 0) Hairline()
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            context.commonsApp.api.locale = loc
                            patch(JSONObject().put("locale", loc))
                            (context as? android.app.Activity)?.recreate()
                        }.padding(vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(context.tr(label), modifier = Modifier.weight(1f), fontFamily = commonsSans())
                        if (locale.startsWith(loc) || locale == loc) Text("✓", color = commonsInk(), fontFamily = commonsSans())
                    }
                }
            }
            SectionLabel(context.tr("settings.sessions"))
            SurfaceCard {
                if (loadingSessions) Text(context.tr("common.loading"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
                else if (sessions.isEmpty()) Text(context.tr("settings.sessionsEmpty"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
                sessions.forEachIndexed { i, session ->
                    if (i > 0) Hairline()
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(session.optString("device").ifBlank { session.optString("platform") }, modifier = Modifier.weight(1f), fontFamily = commonsSans())
                        Pill(context.tr("settings.revoke"), {
                            scope.launch {
                                withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.delete("/api/v1/me/sessions/${session.getString("id")}") } }
                                sessions = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/me/sessions").arr("sessions") }.getOrDefault(sessions) }
                            }
                        })
                    }
                }
            }
            SectionLabel(context.tr("settings.blocked"))
            SurfaceCard {
                if (loadingBlocked) Text(context.tr("common.loading"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
                else if (blocked.isEmpty()) Text(context.tr("settings.blockedEmpty"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
                blocked.forEachIndexed { i, person ->
                    if (i > 0) Hairline()
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(person.optString("displayName"), modifier = Modifier.weight(1f), fontFamily = commonsSans())
                        Pill(context.tr("friends.unblock"), {
                            scope.launch {
                                withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.post("/api/v1/blocks", JSONObject().put("identityId", person.getString("identityId")).put("block", false)) } }
                                blocked = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/blocks").arr("blocked") }.getOrDefault(blocked) }
                            }
                        })
                    }
                }
            }
            SurfaceCard {
                Pill(context.tr("settings.export"), {
                    if (exporting) return@Pill
                    scope.launch {
                        exporting = true
                        exported = ""
                        try {
                            val data = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/me/export") }.getOrNull() } ?: return@launch
                            val savedFile = withContext(Dispatchers.IO) { saveExport(context, data.toString()) }
                            if (savedFile) exported = context.tr("settings.exported", "commons-export.json")
                        } finally {
                            exporting = false
                        }
                    }
                })
                if (exporting) {
                    Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CircularProgressIndicator(Modifier.size(16.dp), color = commonsInk(), strokeWidth = 2.dp)
                        Text(context.tr("settings.exporting"), fontFamily = commonsSans(), color = LocalPalette.current.mute)
                    }
                }
                if (exported.isNotEmpty()) Text(exported, fontFamily = commonsSans(), modifier = Modifier.padding(top = 8.dp))
                Hairline()
                ToggleRow(context.tr("settings.secure"), secure) {
                    secure = it
                    context.commonsApp.api.flagSecure = it
                    val window = (context as? android.app.Activity)?.window
                    if (it) window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    else window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                }
                Hairline()
                Text(context.tr("settings.deleteWarn"), color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 13.sp, modifier = Modifier.padding(vertical = 8.dp))
                Pill(context.tr("settings.deleteAccount"), { confirmDelete = true })
            }
            SurfaceCard {
                MenuRow(R.drawable.ic_settings, context.tr("settings.terms")) { nav.navigate("legal/terms") }
                Hairline()
                MenuRow(R.drawable.ic_settings, context.tr("settings.privacyPolicy")) { nav.navigate("legal/privacy") }
                Hairline()
                MenuRow(R.drawable.ic_settings, context.tr("settings.guidelines")) { nav.navigate("legal/guidelines") }
            }
            Text(context.tr("settings.about") + " · " + BuildConfig.VERSION_NAME, color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 13.sp, modifier = Modifier.padding(bottom = 12.dp))
        }
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    scope.launch {
                        withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.delete("/api/v1/me", JSONObject().put("confirm", "delete").put("scope", "identity")) } }
                        context.commonsApp.api.clearSession()
                        home?.clear()
                        nav.navigate("boot") { popUpTo(nav.graph.id) { inclusive = true } }
                    }
                }) { Text(context.tr("settings.deleteConfirm")) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text(context.tr("common.cancel")) } },
            text = { Text(context.tr("settings.deleteWarn"), fontFamily = commonsSans()) },
        )
    }
}

@Composable
private fun Notes(nav: NavHostController) {
    val context = LocalContext.current
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) {
        items = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/notifications").arr("notifications") }.getOrDefault(emptyList()) }
    }
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(context.tr("notifications.title"), { nav.popBackStack() }) {
            Pill(context.tr("notifications.markRead"), {
                scope.launch {
                    withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.post("/api/v1/notifications/read", JSONObject()) } }
                    items = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/notifications").arr("notifications") }.getOrDefault(items) }
                }
            })
        }
        LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (items.isEmpty()) {
                item(key = "notes-empty") { EmptyCard(context.tr("notifications.title"), context.tr("notifications.empty")) }
            }
            itemsIndexed(items, key = { i, note -> note.optString("id").ifBlank { "note-$i" } }) { _, note ->
                SurfaceCard {
                    Text(note.optString("title"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                    Text(note.optString("body"), fontFamily = commonsSans(), color = LocalPalette.current.mute, fontSize = 14.sp)
                }
            }
        }
    }
}

@Composable
private fun Admin(nav: NavHostController) {
    val context = LocalContext.current
    var realm by remember { mutableStateOf("commons") }
    var rows by remember { mutableStateOf(listOf<JSONObject>()) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(realm) {
        rows = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/admin?scope=requests&realm=$realm").arr("requests") }.getOrDefault(emptyList()) }
    }
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(context.tr("admin.title"), { nav.popBackStack() })
        LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item(key = "admin-realms") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill(context.tr("splash.word"), { realm = "commons" }, filled = realm == "commons")
                    Pill(context.tr("realm.splinklez"), { realm = "splinklez" }, filled = realm == "splinklez")
                }
            }
            if (rows.isEmpty()) {
                item(key = "admin-empty") { EmptyCard(context.tr("admin.requests"), context.tr("admin.requestsEmpty")) }
            }
            itemsIndexed(rows, key = { i, row -> row.optString("id").ifBlank { "admin-$i" } }) { _, row ->
                SurfaceCard {
                    Text(row.optString("name"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(8.dp))
                    InkButton(onClick = {
                        scope.launch {
                            withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.post("/api/v1/moderation?realm=$realm", JSONObject().put("action", "approve").put("requestId", row.optString("id"))) } }
                            rows = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/admin?scope=requests&realm=$realm").arr("requests") }.getOrDefault(rows) }
                        }
                    }) { Text(context.tr("admin.approve")) }
                }
            }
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
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(context.tr(title), { nav.popBackStack() })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
            SurfaceCard { Text(context.tr(body), fontFamily = commonsSans()) }
        }
    }
}

@Composable
private fun Add(nav: NavHostController, token: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(context.tr("friends.add"), { nav.popBackStack() })
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SurfaceCard {
                Text(context.tr("friends.add"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(12.dp))
                InkButton(onClick = {
                    scope.launch {
                        withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("inviteToken", token)) } }
                        nav.navigate("home")
                    }
                }, modifier = Modifier.fillMaxWidth()) { Text(context.tr("friends.accept")) }
            }
        }
    }
}
