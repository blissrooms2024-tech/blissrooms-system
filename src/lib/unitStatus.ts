/**
 * A unit kept for trying the system out. Management sees it as usual; agents never do — not in
 * their room list, the 楼盘 → 单位 → 房间 pickers or search — and an agent can't open a contract
 * on it, so nobody signs a real tenant into it by mistake. Set from the unit's 编辑 → 状态.
 */
export const TEST_STATUS = "Testing";

export const isTestUnit = (p: { status?: string | null } | null | undefined) => p?.status === TEST_STATUS;

/** Units an agent may see. (A plain `not` would also drop units with no status at all.) */
export const AGENT_VISIBLE_UNIT = { OR: [{ status: null }, { status: { not: TEST_STATUS } }] };

/** Rooms an agent may see: not in a test unit (a room with no unit stays). */
export const AGENT_VISIBLE_ROOM = { OR: [{ propertyId: null }, { property: AGENT_VISIBLE_UNIT }] };
