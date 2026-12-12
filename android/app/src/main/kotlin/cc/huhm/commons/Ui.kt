package cc.huhm.commons

import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

private val Ink = Color(0xFF1C1917)
private val Paper = Color(0xFFF3F0EA)
private val Action = Color(0xFF0F6E56)
private val Inter = FontFamily(Font(R.font.inter_tight, FontWeight.Normal), Font(R.font.inter_tight, FontWeight.Medium))
private val Accent = FontFamily(Font(R.font.instrument_serif_italic, FontWeight.Normal, FontStyle.Italic))

@Composable
fun CommonsNav(link: String?) {
    val nav = rememberNavController()
    NavHost(nav, startDestination = "boot") {
        composable("boot") { Boot(nav, link) }
        composable("sign") { Sign(nav) }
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
    }
}

@Composable
private fun Boot(nav: NavHostController, link: String?) {
    val api = LocalContext.current.commonsApp.api
    LaunchedEffect(Unit) {
        val dest = when {
            api.token.isNullOrBlank() -> "sign"
            else -> runCatching { withContext(Dispatchers.IO) { api.get("/api/v1/me") } }.getOrNull()?.let { me ->
                if (me.optBoolean("needsOnboarding")) "onboarding" else "home"
            } ?: "sign"
        }
        val next = if (link?.startsWith("/add/") == true) "add/${link.removePrefix("/add/")}" else dest
        nav.navigate(next) { popUpTo("boot") { inclusive = true } }
    }
    Box(Modifier.fillMaxSize().background(Paper), contentAlignment = Alignment.Center) { Text("Commons", fontFamily = Accent, fontSize = 40.sp) }
}

@Composable
private fun Sign(nav: NavHostController) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf("") }
    val t = remember { { key: String -> context.tr(key) } }
    DistortionWave(play = true, reduced = false, Modifier.fillMaxSize().background(Paper)) {
        Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Spacer(Modifier.height(48.dp))
            Text(t("intro.title"), fontFamily = Inter, fontSize = 36.sp, color = Ink)
            Text(t("intro.lead"), fontFamily = Inter, color = Ink.copy(alpha = 0.7f))
            Text(t("intro.fact"), fontFamily = Inter)
            Button(onClick = {
                scope.launch {
                    val idToken = googleToken(context)
                    if (idToken == null) { error = t("intro.missingGoogle"); return@launch }
                    val res = withContext(Dispatchers.IO) {
                        context.commonsApp.api.post("/api/v1/auth/google", JSONObject().put("idToken", idToken))
                    }
                    context.commonsApp.api.token = res.getString("token")
                    nav.navigate("boot") { popUpTo("sign") { inclusive = true } }
                }
            }) { Text(t("intro.signIn")) }
            if (error.isNotEmpty()) Text(error)
        }
    }
}

private suspend fun googleToken(context: android.content.Context): String? {
    if (BuildConfig.GOOGLE_WEB_CLIENT_ID.isBlank()) return null
    return runCatching {
        val option = GetGoogleIdOption.Builder().setFilterByAuthorizedAccounts(false).setServerClientId(BuildConfig.GOOGLE_WEB_CLIENT_ID).build()
        val req = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val result = CredentialManager.create(context).getCredential(context, req)
        val cred = result.credential as? CustomCredential ?: return null
        if (cred.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) return null
        GoogleIdTokenCredential.createFrom(cred.data).idToken
    }.getOrNull()
}

@Composable
private fun Onboarding(nav: NavHostController) {
    val context = LocalContext.current
    val t = { key: String -> context.tr(key) }
    var name by remember { mutableStateOf("") }
    var handle by remember { mutableStateOf("") }
    var age by remember { mutableStateOf("adult") }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(Paper).padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(t("onboarding.title"), fontFamily = Inter, fontSize = 28.sp)
        Text(t("onboarding.rules"), fontFamily = Inter)
        BasicTextField(name, { name = it }, textStyle = TextStyle(fontFamily = Inter, fontSize = 16.sp), modifier = Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(12.dp)).padding(12.dp))
        BasicTextField(handle, { handle = it }, textStyle = TextStyle(fontFamily = Inter, fontSize = 16.sp), modifier = Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(12.dp)).padding(12.dp))
        Row {
            Button(onClick = { age = "adult" }) { Text(t("onboarding.adult")) }
            Button(onClick = { age = "minor" }) { Text(t("onboarding.minor")) }
        }
        Button(onClick = {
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
    val labels = listOf("tabs.chats", "tabs.friends", "tabs.communities", "tabs.discover", "tabs.me").map { context.tr(it) }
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
    }
    Box(Modifier.fillMaxSize().background(Paper)) {
        HorizontalPager(pager, Modifier.fillMaxSize()) { page ->
            when (page) {
                0 -> JsonList(context.tr("tabs.chats"), if (chats.isEmpty()) context.tr("chats.emptyTitle") else null, chats) {
                    nav.navigate("chat/${it.getString("id")}")
                }
                1 -> Column(Modifier.fillMaxSize().padding(16.dp)) {
                    Text(context.tr("tabs.friends"), fontFamily = Inter, fontSize = 28.sp)
                    requests.forEach { req ->
                        Row {
                            Text(req.optString("fromName"), modifier = Modifier.weight(1f))
                            if (req.optBoolean("incoming")) Button(onClick = {
                                scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests/${req.getString("id")}/accept") } }
                            }) { Text(context.tr("friends.accept")) }
                        }
                    }
                    people.forEach { person ->
                        Text(person.optString("displayName") + " @" + person.optString("handle"), modifier = Modifier.clickable {
                            scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("toHandle", person.optString("handle"))) } }
                        }.padding(vertical = 8.dp))
                    }
                    friends.filter { !it.optBoolean("hidden") }.forEach { friend ->
                        Text((friend.optString("nickname").ifBlank { friend.optString("displayName") }), modifier = Modifier.clickable {
                            scope.launch {
                                val room = withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/chats/dm", JSONObject().put("identityId", friend.getString("identityId"))) }
                                nav.navigate("chat/${room.getString("roomId")}")
                            }
                        }.padding(vertical = 8.dp), fontFamily = Inter)
                    }
                    if (friends.isEmpty()) Text(context.tr("friends.emptyBody"))
                }
                2 -> Column(Modifier.padding(16.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(context.tr("tabs.communities"), fontSize = 28.sp, fontFamily = Inter)
                        Text(context.tr("communities.create"), modifier = Modifier.clickable { nav.navigate("new") }, color = Action)
                    }
                    if (communities.isEmpty()) Text(context.tr("communities.emptyBody"))
                    communities.forEach { c ->
                        Text(c.optString("name"), modifier = Modifier.clickable { nav.navigate("community/${c.getString("id")}") }.padding(vertical = 10.dp), fontFamily = Inter)
                    }
                }
                3 -> Column(Modifier.padding(16.dp)) {
                    Text(context.tr("discover.trending"), fontSize = 28.sp, fontFamily = Inter)
                    discover.forEach { c -> Text(c.optString("name"), modifier = Modifier.clickable { nav.navigate("community/${c.getString("id")}") }.padding(vertical = 8.dp)) }
                    Text(context.tr("discover.people"), fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 16.dp))
                    people.forEach { Text(it.optString("displayName")) }
                }
                else -> Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(me?.optJSONObject("profile")?.optString("displayName") ?: context.tr("tabs.me"), fontSize = 28.sp, fontFamily = Inter)
                    Text("@" + (me?.optJSONObject("profile")?.optString("handle") ?: ""), fontFamily = Inter)
                    Text(context.tr("me.settings"), color = Action, modifier = Modifier.clickable { nav.navigate("settings") })
                    Text(context.tr("me.notifications"), color = Action, modifier = Modifier.clickable { nav.navigate("notifications") })
                    if (me?.optBoolean("admin") == true) Text(context.tr("admin.title"), color = Action, modifier = Modifier.clickable { nav.navigate("admin") })
                }
            }
        }
        LiquidGlass(Modifier.align(Alignment.BottomCenter).padding(16.dp).navigationBarsPadding().fillMaxWidth().height(66.dp)) {
            Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                labels.forEachIndexed { i, label ->
                    Column(
                        Modifier.weight(1f).clickable {
                            haptic(view)
                            scope.launch { pager.animateScrollToPage(i) }
                        },
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(Modifier.size(if (pager.currentPage == i) 8.dp else 4.dp).clip(CircleShape).background(if (pager.currentPage == i) Action else Ink.copy(alpha = 0.3f)))
                        Text(label, fontSize = 11.sp, fontFamily = Inter, color = if (pager.currentPage == i) Ink else Ink.copy(alpha = 0.55f))
                    }
                }
            }
        }
    }
}

private fun haptic(view: View) {
    view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
}

@Composable
private fun JsonList(title: String, empty: String?, rows: List<JSONObject>, onClick: (JSONObject) -> Unit) {
    LazyColumn(Modifier.fillMaxSize().padding(16.dp)) {
        item { Text(title, fontSize = 28.sp, fontFamily = Inter) }
        if (rows.isEmpty() && empty != null) item { Text(empty, modifier = Modifier.padding(top = 12.dp)) }
        items(rows, key = { it.optString("id") }) { row ->
            Column(Modifier.fillMaxWidth().clickable { onClick(row) }.padding(vertical = 10.dp)) {
                Text(row.optString("title").ifBlank { row.optString("name") }, fontFamily = Inter, fontWeight = FontWeight.Medium)
                Text(row.optJSONObject("lastMessage")?.optString("body").orEmpty(), color = Ink.copy(alpha = 0.6f), fontSize = 14.sp)
            }
        }
    }
}

@Composable
private fun Chat(nav: NavHostController, id: String) {
    val context = LocalContext.current
    var messages by remember { mutableStateOf(listOf<JSONObject>()) }
    var text by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) {
        messages = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/rooms/$id/messages").arr("messages") }
    }
    Column(Modifier.fillMaxSize().background(Paper)) {
        Text(context.tr("common.back"), modifier = Modifier.padding(16.dp).clickable { nav.popBackStack() }, color = Action)
        LazyColumn(Modifier.weight(1f).padding(horizontal = 16.dp)) {
            items(messages, key = { it.optString("id") }) { msg ->
                val mine = false
                Text(
                    if (msg.optString("state") == "recalled") context.tr("chats.recalled") else msg.optString("body"),
                    modifier = Modifier.padding(vertical = 4.dp).background(if (mine) Action.copy(0.15f) else Color.White, RoundedCornerShape(16.dp)).padding(10.dp),
                    fontFamily = Inter,
                )
            }
        }
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicTextField(text, { text = it }, modifier = Modifier.weight(1f).background(Color.White, RoundedCornerShape(16.dp)).padding(12.dp), textStyle = TextStyle(fontFamily = Inter))
            Button(onClick = {
                val body = text
                text = ""
                scope.launch {
                    withContext(Dispatchers.IO) {
                        context.commonsApp.api.post("/api/v1/rooms/$id/messages", JSONObject().put("kind", "text").put("body", body).put("clientMsgId", java.util.UUID.randomUUID().toString()))
                    }
                    messages = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/rooms/$id/messages").arr("messages") }
                }
            }) { Text(context.tr("common.send")) }
        }
    }
}

@Composable
private fun Community(nav: NavHostController, id: String) {
    val context = LocalContext.current
    var info by remember { mutableStateOf<JSONObject?>(null) }
    var polls by remember { mutableStateOf(listOf<JSONObject>()) }
    var events by remember { mutableStateOf(listOf<JSONObject>()) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) {
        info = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/communities/$id") }
        polls = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/communities/$id/polls").arr("polls") }.getOrDefault(emptyList()) }
        events = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/communities/$id/events").arr("events") }.getOrDefault(emptyList()) }
    }
    val community = info?.optJSONObject("community")
    Column(Modifier.fillMaxSize().background(Paper).padding(16.dp)) {
        Text(context.tr("common.back"), color = Action, modifier = Modifier.clickable { nav.popBackStack() })
        Text(community?.optString("name").orEmpty(), fontSize = 28.sp, fontFamily = Inter)
        Text(community?.optString("description").orEmpty())
        if (info?.optJSONObject("membership") == null) {
            Button(onClick = {
                scope.launch {
                    withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/communities/$id/join", JSONObject().put("acceptRules", true)) }
                    info = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/communities/$id") }
                }
            }) { Text(context.tr("communities.join")) }
        }
        Text(context.tr("communities.polls"), fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 12.dp))
        polls.forEach { poll ->
            Text(poll.optString("question"), fontFamily = Inter)
            val options = poll.optJSONArray("options")
            if (options != null) for (i in 0 until options.length()) {
                Text(options.getString(i), modifier = Modifier.clickable {
                    scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/polls/${poll.getString("id")}/votes", JSONObject().put("optionIndex", i)) } }
                }.padding(vertical = 4.dp))
            }
        }
        Text(context.tr("communities.events"), fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 12.dp))
        events.forEach { event ->
            Text(event.optString("title") + " · " + DateFormat.getDateTimeInstance().format(Date(event.optLong("startsAt"))), fontFamily = Inter)
            Row {
                listOf("going" to "communities.rsvpGoing", "maybe" to "communities.rsvpMaybe", "no" to "communities.rsvpNo").forEach { (status, key) ->
                    Text(context.tr(key), modifier = Modifier.clickable {
                        scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/events/${event.getString("id")}/rsvp", JSONObject().put("status", status)) } }
                    }.padding(8.dp), color = Action)
                }
            }
        }
        info?.optJSONArray("rooms")?.let { rooms ->
            for (i in 0 until rooms.length()) {
                val room = rooms.getJSONObject(i)
                Text(room.optString("name"), modifier = Modifier.clickable { nav.navigate("chat/${room.getString("id")}") }.padding(vertical = 6.dp))
            }
        }
    }
}

@Composable
private fun NewCommunity(nav: NavHostController) {
    val context = LocalContext.current
    var name by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(Paper).padding(16.dp)) {
        Text(context.tr("communities.create"), fontSize = 28.sp, fontFamily = Inter)
        BasicTextField(name, { name = it }, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).background(Color.White).padding(12.dp))
        BasicTextField(description, { description = it }, modifier = Modifier.fillMaxWidth().background(Color.White).padding(12.dp))
        Button(onClick = {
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
    Column(Modifier.fillMaxSize().background(Paper).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(context.tr("common.back"), color = Action, modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("me.settings"), fontSize = 28.sp, fontFamily = Inter)
        listOf("zh-Hant", "en", "ja", "zh-Hans", "ko").forEach { loc ->
            Text(loc, modifier = Modifier.clickable {
                context.commonsApp.api.locale = loc
                context.commonsApp.api.let { api ->
                    Thread { runCatching { api.patch("/api/v1/me", JSONObject().put("locale", loc)) } }.start()
                }
            }, fontFamily = Inter)
        }
        Text(context.tr("settings.export"), modifier = Modifier.clickable {
            Thread { runCatching { context.commonsApp.api.get("/api/v1/me/export") } }.start()
        })
        Text(context.tr("settings.terms"), modifier = Modifier.clickable { nav.navigate("legal/terms") })
        Text(context.tr("settings.privacyPolicy"), modifier = Modifier.clickable { nav.navigate("legal/privacy") })
        Text(context.tr("settings.guidelines"), modifier = Modifier.clickable { nav.navigate("legal/guidelines") })
        Text(BuildConfig.VERSION_NAME, fontFamily = Inter)
    }
}

@Composable
private fun Notes(nav: NavHostController) {
    val context = LocalContext.current
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    LaunchedEffect(Unit) { items = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/notifications").arr("notifications") } }
    Column(Modifier.fillMaxSize().background(Paper).padding(16.dp)) {
        Text(context.tr("common.back"), color = Action, modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("notifications.title"), fontSize = 28.sp, fontFamily = Inter)
        if (items.isEmpty()) Text(context.tr("notifications.empty"))
        items.forEach { Text(it.optString("title") + " " + it.optString("body"), modifier = Modifier.padding(vertical = 6.dp), fontFamily = Inter) }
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
    Column(Modifier.fillMaxSize().background(Paper).padding(16.dp)) {
        Text(context.tr("common.back"), color = Action, modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("admin.title"), fontSize = 28.sp)
        Row {
            Text("commons", modifier = Modifier.clickable { realm = "commons" }.padding(8.dp))
            Text("splinklez", modifier = Modifier.clickable { realm = "splinklez" }.padding(8.dp))
        }
        rows.forEach { row ->
            Text(row.optString("name"))
            Button(onClick = {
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
    Column(Modifier.fillMaxSize().background(Paper).padding(16.dp)) {
        Text(context.tr("common.back"), color = Action, modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr(title), fontSize = 28.sp, fontFamily = Inter)
        Text(context.tr(body), fontFamily = Inter)
    }
}

@Composable
private fun Add(nav: NavHostController, token: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(Paper).padding(16.dp)) {
        Text(context.tr("friends.add"), fontSize = 28.sp, fontFamily = Inter)
        Button(onClick = {
            scope.launch {
                withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("inviteToken", token)) }
                nav.navigate("home")
            }
        }) { Text(context.tr("friends.accept")) }
    }
}
