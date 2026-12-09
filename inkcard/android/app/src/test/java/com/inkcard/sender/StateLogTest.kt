package com.inkcard.sender

import org.junit.Assert.assertEquals
import org.junit.Test

class StateLogTest {
    @Test
    fun stateLogFormatsBatteryAndTail() {
        assertEquals(
            "state ok, 400x600 chunk=240 battery=99% tail=19",
            ImagePack.stateLog(400, 600, 240, 99, 0x19)
        )
    }

    @Test
    fun stateLogTailIsTwoHexDigits() {
        assertEquals(
            "state ok, 400x600 chunk=240 battery=100% tail=0a",
            ImagePack.stateLog(400, 600, 240, 100, 0x0A)
        )
    }
}
