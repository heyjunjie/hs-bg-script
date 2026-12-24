package club.xiaojiawei.hs.builtin.strategy.battlegrounds

/**
 * 轻量 RFC-8259 JSON 编解码工具，供战棋决策进程协议通信使用。
 * @author 肖嘉威
 * @date 2026/12/20 07:22
 */
internal object BgEngineJson {
    /**
     * 将 Map、List、String、Number、Boolean 或 null 编码为单行 JSON 文本。
     */
    fun encode(value: Any?): String = buildString {
        appendValue(value)
    }

    /**
     * 解析 JSON 文本为 Map、List、String、Number、Boolean 或 null。
     */
    fun decode(text: String): Any? = Parser(text).parseRoot()

    private fun StringBuilder.appendValue(value: Any?) {
        when (value) {
            null -> append("null")
            is Boolean -> append(if (value) "true" else "false")
            is Int, is Long, is Short, is Byte -> append(value.toString())
            is Double -> if (value.isFinite()) append(value.toString()) else append("null")
            is Float -> if (value.isFinite()) append(value.toString()) else append("null")
            is Number -> append(value.toString())
            is String -> appendString(value)
            is Map<*, *> -> {
                append('{')
                var first = true
                for ((k, v) in value) {
                    if (k == null) continue
                    if (!first) append(',')
                    first = false
                    appendString(k.toString())
                    append(':')
                    appendValue(v)
                }
                append('}')
            }

            is Iterable<*> -> {
                append('[')
                var first = true
                for (item in value) {
                    if (!first) append(',')
                    first = false
                    appendValue(item)
                }
                append(']')
            }

            else -> appendString(value.toString())
        }
    }

    private fun StringBuilder.appendString(text: String) {
        append('"')
        for (ch in text) {
            when (ch) {
                '"' -> append("\\\"")
                '\\' -> append("\\\\")
                '\b' -> append("\\b")
                '\u000C' -> append("\\f")
                '\n' -> append("\\n")
                '\r' -> append("\\r")
                '\t' -> append("\\t")
                else -> {
                    if (ch.code < 0x20) {
                        append("\\u")
                        append(ch.code.toString(16).padStart(4, '0'))
                    } else {
                        append(ch)
                    }
                }
            }
        }
        append('"')
    }

    private class Parser(private val src: String) {
        private var pos = 0

        fun parseRoot(): Any? {
            skipWhitespace()
            val value = parseValue()
            skipWhitespace()
            require(pos == src.length) { "JSON 存在多余内容，位置：$pos" }
            return value
        }

        private fun parseValue(): Any? {
            skipWhitespace()
            require(pos < src.length) { "JSON 提前结束" }
            return when (src[pos]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> parseString()
                't' -> parseLiteral("true", true)
                'f' -> parseLiteral("false", false)
                'n' -> parseLiteral("null", null)
                else -> parseNumber()
            }
        }

        private fun parseObject(): Map<String, Any?> {
            expect('{')
            val map = linkedMapOf<String, Any?>()
            skipWhitespace()
            if (peek() == '}') {
                pos++
                return map
            }
            while (true) {
                skipWhitespace()
                val key = parseString()
                skipWhitespace()
                expect(':')
                val value = parseValue()
                map[key] = value
                skipWhitespace()
                when (peek()) {
                    ',' -> pos++
                    '}' -> {
                        pos++
                        return map
                    }

                    else -> throw IllegalArgumentException("JSON 对象语法错误，位置：$pos")
                }
            }
        }

        private fun parseArray(): List<Any?> {
            expect('[')
            val list = mutableListOf<Any?>()
            skipWhitespace()
            if (peek() == ']') {
                pos++
                return list
            }
            while (true) {
                list.add(parseValue())
                skipWhitespace()
                when (peek()) {
                    ',' -> pos++
                    ']' -> {
                        pos++
                        return list
                    }

                    else -> throw IllegalArgumentException("JSON 数组语法错误，位置：$pos")
                }
            }
        }

        private fun parseString(): String {
            expect('"')
            val sb = StringBuilder()
            while (pos < src.length) {
                val ch = src[pos++]
                when (ch) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        require(pos < src.length) { "JSON 转义序列不完整" }
                        when (val esc = src[pos++]) {
                            '"', '\\', '/' -> sb.append(esc)
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                require(pos + 4 <= src.length) { "JSON Unicode 转义不完整" }
                                val code = src.substring(pos, pos + 4).toInt(16)
                                sb.append(code.toChar())
                                pos += 4
                            }

                            else -> throw IllegalArgumentException("未知 JSON 转义字符：\\$esc")
                        }
                    }

                    else -> sb.append(ch)
                }
            }
            throw IllegalArgumentException("JSON 字符串未闭合")
        }

        private fun parseNumber(): Number {
            val start = pos
            if (peek() == '-') pos++
            while (pos < src.length && src[pos].isDigit()) pos++
            var floating = false
            if (peek() == '.') {
                floating = true
                pos++
                while (pos < src.length && src[pos].isDigit()) pos++
            }
            if (peek() == 'e' || peek() == 'E') {
                floating = true
                pos++
                if (peek() == '+' || peek() == '-') pos++
                while (pos < src.length && src[pos].isDigit()) pos++
            }
            val token = src.substring(start, pos)
            return if (floating) token.toDouble() else token.toLong()
        }

        private fun parseLiteral(literal: String, value: Any?): Any? {
            require(src.startsWith(literal, pos)) { "JSON 字面量错误，位置：$pos" }
            pos += literal.length
            return value
        }

        private fun expect(ch: Char) {
            require(pos < src.length && src[pos] == ch) { "期望 '$ch'，位置：$pos" }
            pos++
        }

        private fun peek(): Char? = if (pos < src.length) src[pos] else null

        private fun skipWhitespace() {
            while (pos < src.length && src[pos] <= ' ') pos++
        }
    }
}
