package com.inkcard.sender

/** .icp format: raw 120000 bytes, 2 pixels per byte, high nibble
 *  first, palette indices 0 black, 1 white, 2 yellow, 3 red,
 *  5 blue, 6 green. Sent to the card in 500 x 240 byte chunks. */
object ImagePack {
    const val CHUNKS = 500
    const val CHUNK = 240

    fun chunks(image: ByteArray): List<ByteArray> {
        require(image.size == CHUNKS * CHUNK) { "need ${CHUNKS * CHUNK} bytes" }
        return (0 until CHUNKS).map { image.copyOfRange(it * CHUNK, (it + 1) * CHUNK) }
    }

    /** One-line state log: no stray format verbs, tail as two hex digits. */
    fun stateLog(sw: Int, sh: Int, chunk: Int, battery: Int, tail: Byte): String {
        return "state ok, ${sw}x${sh} chunk=$chunk battery=$battery%% tail=%02x"
            .format(tail.toInt() and 0xFF)
    }
}
