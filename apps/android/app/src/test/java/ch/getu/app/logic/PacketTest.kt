package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class PacketTest {
    @Test fun bundledManifestHasTheSixCodesWithGermanNames() {
        assertEquals(listOf("BA", "RE", "BO", "SSB", "SR", "SP"), Packet.codes)
        assertEquals("Schaukelringe", Packet.name("SR"))
        assertEquals("XY", Packet.name("XY"))
    }
}
