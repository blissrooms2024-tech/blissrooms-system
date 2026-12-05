/**
 * A unit kept for trying the system out. Management sees it as usual; agents never do — not in
 * their room list, the 楼盘 → 单位 → 房间 pickers or search — and an agent can't open a contract
 * on it, so nobody signs a real tenant into it by mistake. Set from the unit's 编辑 → 状态.
 */
export const TEST_STATUS = "Testing";

export const isTestUnit = (p: { status?: string | null } | null | undefined) => p?.status === TEST_STATUS;

/**
 * A new unit still being got ready (新单位进度, docs/RULES.md 第 23 条): set when 装修部 starts its
 * progress sheet, back to Active once 开放出租 is ticked. Agents don't see it until then; for
 * everything else (codes, bills, P&L) it's an ordinary unit.
 */
export const SETUP_STATUS = "Setup";
export const isSetupUnit = (p: { status?: string | null } | null | undefined) => p?.status === SETUP_STATUS;

/** Statuses an agent never sees: 测试 and 装修中. */
export const AGENT_HIDDEN_STATUSES: readonly string[] = [TEST_STATUS, SETUP_STATUS];
export const isAgentHiddenUnit = (p: { status?: string | null } | null | undefined) => !!p?.status && AGENT_HIDDEN_STATUSES.includes(p.status);

/** Units an agent may see. (A plain `not` would also drop units with no status at all.) */
export const AGENT_VISIBLE_UNIT = { OR: [{ status: null }, { status: { notIn: [...AGENT_HIDDEN_STATUSES] } }] };

/** Rooms an agent may see: not in a test unit (a room with no unit stays). */
export const AGENT_VISIBLE_ROOM = { OR: [{ propertyId: null }, { property: AGENT_VISIBLE_UNIT }] };
