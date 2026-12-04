import * as getu from "@getu/packet-getu";

/** The packets installed in this server, by manifest id. A training's `packet` picks its plan logic. */
export const packets = { getu } as const;
export type PacketId = keyof typeof packets;
