package cc.huhm.commons

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Fails CI when a locale catalog drifts or a Compose Text literal bypasses strings.xml. */
class I18nAuditTest {
    @Test
    fun catalogsMatchAndComposeTextUsesResources() {
        val module = moduleDir()
        val res = File(module, "src/main/res")
        val locales = listOf("values", "values-en", "values-ja", "values-ko", "values-zh-rCN", "values-zh-rTW")
        val keys = locales.associateWith { locale ->
            stringNames(File(res, "$locale/strings.xml"))
        }
        val base = keys.getValue("values")
        val problems = mutableListOf<String>()
        locales.drop(1).forEach { locale ->
            val missing = base - keys.getValue(locale)
            val extra = keys.getValue(locale) - base
            if (missing.isNotEmpty()) problems += "$locale missing ${missing.sorted().joinToString()}"
            if (extra.isNotEmpty()) problems += "$locale extra ${extra.sorted().joinToString()}"
        }
        val textLiteral = Regex("""\bText\s*\(\s*"((?:\\.|[^"\\])*)"""")
        val described = Regex("""contentDescription\s*=\s*"((?:\\.|[^"\\])*)"""")
        val referenced = Regex("""(?<!\w)(?:tr|t)\(\s*"([A-Za-z0-9_.]+)"\s*[,)]""")
        File(module, "src/main/kotlin").walkTopDown().filter { it.extension == "kt" }.forEach { file ->
            val source = file.readText()
            val rel = file.relativeTo(module).path
            sequenceOf(textLiteral, described).forEach { pattern ->
                pattern.findAll(source).forEach { match ->
                    val literal = match.groupValues[1]
                    if (literal.any { it.isLetter() }) {
                        val line = source.substring(0, match.range.first).count { it == '\n' } + 1
                        problems += "$rel:$line hardcoded \"$literal\""
                    }
                }
            }
            referenced.findAll(source).forEach { match ->
                val key = match.groupValues[1].replace('.', '_')
                if (key !in base) {
                    val line = source.substring(0, match.range.first).count { it == '\n' } + 1
                    problems += "$rel:$line missing string $key"
                }
            }
        }
        assertTrue(problems.joinToString("\n"), problems.isEmpty())
    }

    private fun stringNames(file: File): Set<String> {
        val names = Regex("""<string\s+name="([^"]+)"""").findAll(file.readText()).map { it.groupValues[1] }.toSet()
        check(names.isNotEmpty()) { "no strings in ${file.path}" }
        return names
    }

    private fun moduleDir(): File {
        val cwd = File(System.getProperty("user.dir") ?: ".")
        return when {
            File(cwd, "src/main/res/values/strings.xml").exists() -> cwd
            File(cwd, "app/src/main/res/values/strings.xml").exists() -> File(cwd, "app")
            else -> error("strings.xml not found from ${cwd.absolutePath}")
        }
    }
}
