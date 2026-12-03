# Bliss Rooms 系统规则总表

这个系统由 3 个 session 一起做：**Agent**、**租客**、**管理层**。
3 个 session 分开的，只是「谁看到什么页面、什么功能」。**计算和规则只有一套**，全部写在下面列出的函数里，3 边共用。

## 每个 session 都要遵守

1. **用到下面任何一条规则，一定 import 那个函数**，不要在页面或 API 里自己再写一次公式（就算只是「加 2 个月」「减已付」这种小算法）。
2. **要改规则，先问 Chloe。** 规则的最后决定在管理层 session；跟别的 session 有冲突，先跟 Chloe 说。
3. 规则改了，**3 样一起改**：那个函数、这份文件、`tests/rules.test.ts` 里的例子。
4. 开 PR 前跑 `npm run test:rules`。GitHub 上每个 PR 也会自动跑「Rules check」。跑不过 = 有规则被改了或改坏了。
5. 发现两个地方算法不一样：不要自己挑一个，改成都用这份文件里的函数，PR 里写清楚。

---

## 1. 合约日期和月数 — `src/lib/tenure.ts`

| 规则 | 函数 | 例子 |
|---|---|---|
| 租约开始日由 Agent 自己选，开新合同和报价都一样，不从入住日猜 | — | 入住 2/12，开始日可以选 1/12、2/12 或 1/1 |
| 到期日 = 开始日 + 租期 − 1 天，再推到那个月最后一天 | `contractExpiry` | 15/10/2026 租 12 个月 → 31/10/2027；1/12/2026 → 30/11/2027；2/12/2026 → 31/12/2027 |
| 月数：开始日是 1 号，开始那个月算第 1 个月；不是 1 号，开始那个月是 Pro-rata，不算，从下个月数到到期日那个月 | `monthsBetween` | 1/12/2026–30/11/2027 = 12；2/12/2026–31/12/2027 = 12；2/12/2026–1/12/2027 = 12；2/12/2026–30/11/2027 = 11 |
| 两个方向一定对得上 | — | `monthsBetween(s, contractExpiry(s, n)) === n` |
| 续约：旧到期日的第二天开始，同样推到月尾 | `renewalDates` | 到期 31/12/2026 → 1/1/2027–31/12/2027 |
| 编辑合同：改日期 → 租期自动重算；改租期 → 到期日自动重算 | 同上 | |
| 预付租金付的是第一个完整的月 | `firstFullMonth` | 开始 2/12/2026 → 预付 1/1/2027–31/1/2027 |
| 日期一律按马来西亚日期 | `myDay`、`todayMY`、`fmtDate`（`src/lib/format.ts`） | 数据库 2026-12-01T16:00Z = 2/12/2026 |

合约上的「租期」= 租客签的月数（印在合约上，佣金也用它）。合同页如果发现租期跟日期算出来不一样，会出现黄色提醒，请在「编辑合同」改对。

## 2. 押金和费用 — 跟楼盘走：`src/lib/contractDefaults.ts`（`DEPOSIT_PLANS`、`depositPlanOf`）

每个楼盘用一套押金规则（`Building.depositPlan`），Boss / Admin 在「楼盘 → 💰 押金规则」选；没选 = 标准，新楼盘也是标准。

| 押金规则 | 用的楼盘（1/12/2026） | 押金（可退） | 水电押金（可退） | 预付租金 | 门卡（可退） | Admin Fee（不可退） |
|---|---|---|---|---|---|---|
| 标准 `STANDARD` | 其他全部 | 1 个月房租 | 半个月房租 | 1 个月 | RM100 一套 | RM200 |
| `TWO_MONTHS` | Pixel City、Nikka City | 2 个月房租 | 半个月房租 | 1 个月 | RM100 一套 | RM250 |
| `TWO_MONTHS_NO_UTILITIES` | Midah Ria、1 World | 2 个月房租 | 不收 | 1 个月 | RM100 一套 | RM200 |

- 押金、水电押金只按房租算（**车位不算**）；预付租金 = 房租 + 车位
- Agent 开新合同：按那间房的楼盘自动算好，金额不对 Agent 还是可以自己改（目的是少填错）
- 管理层首页的「报价」选了房间，也按那个楼盘的规则算（`quoteDefaultsFor`），报价和后来开的合同一定一样
- 只影响新开的合同；已经开好的合同不变；续约照旧（押金带过去）
- 租期默认 12 个月（`CONTRACT_DEFAULT_RULES.tenureMonths`）
- 续约行政费 RM200、迟交 RM30/天、其他罚款：`src/lib/config.ts` 的 `FEES`

## 3. Pro-rata — `prorataFor`、`prorataAllowed`（`src/lib/contractDefaults.ts`）

- 打勾才收：入住日算到那个月尾 × (月租 ÷ 那个月的天数)，入住日要付
- 入住 15/10 → 15–31/10 = 17 天 × 月租/31
- **入住日在第一个完整的月里面 = 没有 Pro-rata**：那个月已经是预付租金，再收 Pro-rata 等于收 2 次。开新合同、报价、改合同都不能打勾，系统会写明原因（`prorataAllowed`）
  - 例：开始 1/12、入住 2/12 → 没有 Pro-rata（12 月是预付租金）；开始 1/12、入住 25/11 → Pro-rata 25–30/11；开始 2/12、入住 2/12 → Pro-rata 2–31/12
- 以前打错的：合同页（Admin）会出现「这份合同不应该有 Pro-rata」，按「移除 Pro-rata」（`remove-prorata`）：合约上的 Pro-rata 那一行拿掉、签约总额减掉；已付的「Pro-rata」单改成「预付租金（第一个月）」，钱不变；没付的取消。按之前先列出会改什么，按错可以在活动记录「恢复」

## 4. 押金（押金还欠）— `src/lib/billBreakdown.ts`（`DEPOSIT_ITEMS`、`depositsOwed`）

- **押金 = 押金 + 水电押金 + 门卡押金**
- 租客要付清才能自己填 Move-in 表（Admin 可以帮填）
- Agent 页面的「押金欠」、Agent 佣金的「等押金」都是这一个数

## 5. 总款 / 已收 / 还欠 — `computeBillBreakdown`（`src/lib/billBreakdown.ts`）；很多张合同用 `loadContractMoney`（`src/lib/contractMoney.ts`）

- 管理层、Agent、租客看到的「还欠」一定是同一个数（租客的「一次付清」也用这个数，不另外算）
- **押金、水电押金、门卡押金、Admin Fee**：要收的 = 合同上的金额。开账单只是「请付这笔」，不会多算一次。要多收，先在「编辑合同」改金额（开账单最多只能开还没付、还没开账单的部分）
- **房租、车位**：合同上的月租 = 预付的那个月；之后每个月的账单加上去
- **已收** = 已确认的付款（Paid）。**等审核、被拒绝的交易单不算已收，也不算总款**
- 收款都用 `allocateLumpSum`（Agent / Admin 一笔过收款、开合同时的 Booking、代金券）：按 押金 → 水电押 → Admin Fee → 门卡押 → 车位 → 房租 分；有账单先付最旧的；钱只够付一张账单的一部分，那张账单就分成「已付的部分」和「剩下的」
- 一张账单的钱其实已经用别的收款记了：不罚迟交、不发警告信；下次收款时系统会把它整理掉（`planBillTidy`），总款 / 已收 / 还欠不会变
- 审核交易单时，那个项目如果已经付清（或批准了会多收），会先提醒「可能重复」
- 例：租客自己上传了 balance（等审核），Agent 也记了同一笔 → 还欠 0；审核那张交易单时提醒重复
- **不要用 `Contract.totalOutstanding`**：那是签约当天的快照（印在合约上），不是现在还欠多少
- **取消 + 没收 Booking**（`isBookingForfeited`、`src/lib/forfeit.ts`）：租客入住前取消，已经收到的钱没收、不退；那张合同 总款 = 已收、还欠 = 0，没付的账单一起取消（不罚迟交、不发警告信）

## 6. Agent 佣金 — `src/lib/commission.ts`、`src/lib/commissions.ts`

- 佣金 = 合约月数 ÷ 12 × 月租，**月租 = 房租 + 车位**（`autoCommission`、`commissionRent`；12 个月 = 1 个月租金；6 个月 = 一半；3 个月 = 3/12）
  - 例：房租 RM750 + 车位 RM150，租 12 个月 → 佣金 RM900；6 个月 → RM450
  - 已经发了的佣金金额不变（发的时候就锁住了）
- 月数 = 合约上的「租期」；没填才用第 1 条从日期算
- 只有新租客的新合同（入住日 1/12/2026 或以后）自动算；公司开的、续约、旧合同导入的没有
- 租客做完入住检查 + 押金（第 4 条）全部付清，才变「待发」
- 特别情况：在「Agent 佣金」页按「改金额」
- 用户资料以前的「佣金率」不用了
- **谁可以当负责 Agent**（签 Agent 那栏、拿佣金、进销售排行）= `isAgentUser` / `AGENT_USERS_WHERE`（`src/lib/agents.ts`）：Agent，或在用户资料打勾「也做 Agent」的 Admin。所有 Agent 名单都用它，不要自己写 `role: "AGENT"`
- 「也做 Agent」的 Admin 开合同：负责 Agent 自动是自己（可以改成别的 Agent，或选「公司」= 没有佣金）
- 「也做 Agent」的 Admin 的合同跟 Agent 一样：批准时不会变成公司合同，自己在合同页签 Agent 名，佣金照第 6 条算；自己开的合同自己批准也可以（Chloe 2/12/2026 定）
- **租客取消（按「取消 + 没收 Booking」）**：Agent 佣金 = 半个月租金（(房租 + 车位) ÷ 2；`forfeitCommission`），没有上限（按租金算，不看收了多少 Booking），马上「待发」，不用等入住和押金；不管哪天订的都算；公司开的、续约的没有

| 取消 + 没收 Booking（合同页「⚠️ 要小心」，Admin） | 函数 | 例子 |
|---|---|---|
| 只能在入住前：没有 Move-in 表；续约合同、旧合同导入的不行 | `forfeitPlan` | 已经入住 → 用「终止+没收押金」或「搬出」 |
| 一定要先收到 Booking；有交易单等审核要先审核 | `forfeitPlan` | 还没收到 → 先「收款」记下，或直接删除合同 |
| 按之前先看：收了多少（没收）、几张没付的账单会取消、Agent 佣金多少 | `forfeitPlan` | 房租 RM750 + 车位 RM150，收了 RM750 → 没收 RM750，Agent 佣金 RM450 待发 |
| 合同变「已终止」，房间放回空房；按错可以在活动记录「恢复」 | — | |
| 寄正式通知（email）给租客和 Agent：取消日期、没收多少（引用合约的 Earnest Deposit 条款）、不用再付；Agent 那封写佣金多少。公司开的合同不寄 Agent；已经寄出的 email「恢复」也收不回来 | `notifyTenantBookingForfeited`、`notifyAgentBookingForfeited`（`src/lib/mail.ts`） | |

## 7. 快到期 — `RULES.EXPIRING_SOON_DAYS`（`src/lib/config.ts`）

- **60 天内到期** = 快到期：管理层首页、合同页、续约管理、Agent 空房、租客页面、租客提醒，全部用这一个数

## 8. 交租、逾期、罚款 — `src/lib/monthlyRentJob.ts`、`src/lib/lateFees.ts`（每天跑：`src/app/api/cron/late-fees/route.ts`）、`RENT_ARREARS`

- 每月 23 号自动开下个月的房租单（`vercel.json`），5 号到期（合约写 25 号前交、最迟 5 号）
- 哪个月开什么 = `monthlyRentAction`（`src/lib/rentSchedule.ts`）：第一个完整的月之前不开单（那个月是 Pro-rata）；新合同的第一个完整的月已经用预付租金付了（房租 + 车位），记成已付、不开单；之后每个月照常开单
  - 例：开始 2/12/2026 → 12 月不开单，1 月记「预付租金抵扣」，2 月开始开单
- **罚款只罚房租、车位**：过了到期日还没付，**每份合同每天 RM30**（合约：RM30 for each day of delayed payment），不管有几张单逾期（`billsToFine`、`FINE_PER_DAY`）
  - 例：房租和车位都逾期 → 一天还是 RM30，不是 RM60
  - 罚款单挂在那份合同最旧的一张逾期房租 / 车位单上；罚款本身不会再被罚
- **其他逾期的单只发提醒、不罚**：押金、水电押金、门卡押金、Admin Fee、电费、干衣机、冷气、其他 —— 逾期第 1 天提醒，之后每 3 天一次（`overdueActionFor`、`remindToday`）
- **合约结束了就不罚、不发信**：合同状态是搬走、终止、已续约、已到期，或者租客账号已经停用（到期后第 6 天，第 12 条）（`overdueJobApplies`）。还欠的钱退押金时扣（第 12 条）
- 房租逾期第 2 天（7 号）自动发警告信；第 5 天（10 号）通知 Admin 考虑终止
- 逾期天数一律按马来西亚日期算（`daysOverdue`）

## 9. 测试单位 — `src/lib/unitStatus.ts`

- 楼盘状态「Testing」= 测试单位：Agent 看不到它的单位和房间（`AGENT_VISIBLE_UNIT`、`AGENT_VISIBLE_ROOM`、`isTestUnit`）

## 10. 楼盘代号、单位号码、Room code — `src/lib/roomRef.ts`（`roomRef`、`unitRef`）、`src/lib/codeCheck.ts`（`checkCodes`）

**每个楼盘一定要有代号、每个单位一定要有单位号码，每间房才有 Room code。合同、报销、维修、水电、屋主账单都用这个代号，设了就固定。**

| 规则 | 函数 | 例子 |
|---|---|---|
| Room code = 楼盘代号 + 单位号码 + 房间号 | `roomRef` | PXC + 25-03 + 05 = PXC250305；车位 PXC2503CP1；Cemara A-09-07 房 2 = PCA090702 |
| 单位代号 = 楼盘代号 + 单位号码（报销、水电、屋主账单这些整个单位的东西用它） | `unitRef` | PXC2503 |
| 楼盘代号 = 2 到 6 个英文字母或数字，每栋楼不一样 | `buildingCodeError`、`cleanBuildingCode` | PXC、NCS、1W |
| 单位号码统一写法 | `normUnitNo` | 9-6 → 09-06；a-9-7 → A-09-07 |
| 同一个楼盘里单位号码不能重复；全部房间的 Room code 不能重复 | `checkCodes`、`newClashes` | PC + A-09-07 跟 PCA + 09-07 都是 PCA0907 → 不可以 |
| 代号固定：楼盘代号、单位号码设了就不能清空；改楼盘代号，或改已经固定的单位（楼盘有代号 + 单位号码已存）的楼盘 / 单位号码，系统先说影响几间房、几张合同，确认了才改 | `unitCodeFixed` | |
| 房间已经有合同，房号就固定，不能改 | — | |
| 新开单位一定要选有代号的楼盘（或新楼盘 + 它的代号），一定要填单位号码 | — | PXC 的 25-03 → 系统编号 PXC2503，房间 PXC2503-01 → Room code PXC250301 |
| 单位还没有代号，不能加房间 | — | |
| 没有 Room code 的房间不能开新合同（测试单位除外） | — | |

- 在哪里看、在哪里设：「楼盘」页最上面的「🏷 代号检查」会列出没代号的楼盘、没单位号码的单位、没 Room code 的房间、重复的代号；楼盘代号可以直接在那里设，单位的楼盘和单位号码在「改楼盘 / 单位号码」设（Boss / Admin）
- 「单位资料」里的单位号码填了就锁住，要改去「改楼盘 / 单位号码」（系统会先提醒）
- 测试单位、停用的单位不用代号
- 已经定好的楼盘代号（Chloe 11/30、12/2 给的，系统会自动建议，`BUILDING_CODE_SUGGESTIONS`）：Pixel City Sentral = PXC、Nikka City Sentral = NCS、Majestic Maxim = MM、Pangsapuri Cemara = PC、Midah Ria = MR、Laman Midah = LMA、Golden Triangle 1 = GT1、1 World = 1W、名字有 Lumayan = TLA、Lestari = PL、Platinum Splendor = PS。其他新楼盘要自己给代号
- 谁可以改代号：有 Admin 权限的（Boss、Admin），改之前系统先提醒影响几间房、几张合同（Chloe 2/12/2026 定）
- 页面上一律用 `src/components/RoomRef.tsx` 显示（`RoomRef`、`UnitRef`、`BuildingCode`；打印报表用 `RoomRefText`、`UnitRefText`），搜索框用 `useCodeText` 让 Room code 也搜得到；不要自己拼代号

## 11. 恢复 / 撤回 — `src/lib/undo`（`withActivity` 自动记下，不用每个页面自己做）

- 每个改资料的 API 都要用 `withActivity` 包起来（本来就是这样）：它会记下这个动作改了哪些资料（`UndoJournal`），活动记录就可以按「恢复」改回去
- **系统所有的删除**（DELETE，或路径是 …/delete、…/force-delete）：下面自动弹出 10 秒「撤回」，不用每个页面自己加
- 恢复之前会检查：那些资料之后又被改过，就不恢复（不会盖掉之后的改动）；已经发出去的 email 收不回来
- 谁可以：Boss / Admin 随时在活动记录恢复；自己做的删除，2 分钟内可以自己撤回
- 资料库加了新的关系（连带删除 / 清空），要一起改 `src/lib/undo/schemaInfo.ts` — `tests/undo.test.ts` 会提醒
- 不要用 raw SQL、`createMany` 改资料：系统看不到，那个动作就不能恢复
- 记录保留 90 天

## 12. 草稿、到期、搬走、退押金 — `RULES`（`src/lib/config.ts`）

| 规则 | 设定 / 函数 | 谁做 |
|---|---|---|
| 草稿开了 3 天还没送审批：**没收钱、没账单的** → 自动删掉，删掉之后才把房间（和车位）放回空房 | `RULES.DRAFT_AUTO_DELETE_DAYS` = 3、`staleDraftAction`（`src/lib/draftRules.ts`） | 每天自动（`auto-delete-drafts`） |
| 草稿开了 3 天还没送审批：**已经收了 Booking（或已经有账单）的** → 不删，房间继续留给它；email 提醒那个 Agent 和所有 Admin **一次**：资料齐了就送审批，租客不租了就由 Admin 在合同页取消或删除 | 同上 | 每天自动 |
| 到期日过了，房间自动放回空房（合同本身还是「生效中」，等续约或搬走） | — | 每天自动（`vacate-expired-rooms`） |
| 到期后有 5 天宽限，**第 6 天自动停用租客账号**（还有别的合同没到期就不停用；重新启用只能 Admin 手动） | `RULES.LEASE_EXPIRY_GRACE_DAYS` = 5 | 每天自动（`deactivate-expired-tenants`） |
| Move-out 表：合同生效中、**到期前 14 天**才开放 | `RULES.MOVE_OUT_WINDOW_DAYS` = 14 | |
| 续约管理、管理层首页的到期名单：**到期超过 10 天就不显示**（当作已经搬走） | `RULES.RENEWAL_LIST_HIDE_AFTER_DAYS` = 10 | |
| 退押金：交钥匙后 **30 个工作天内**，扣掉还欠的钱和损坏（合约条款）；押金不能拿来抵月租 | `RULES.DEPOSIT_REFUND_DAYS` = 30 | Admin 手动（系统还没有退押金功能） |

## 13. 谁看到什么（权限）

- 楼盘里面的分页（`HUB_TABS`，`src/app/(app)/units/[propertyCode]/tabs.ts`）：Boss / Admin 全部看到；Agent 只看到 **概况、房间、合同**
- **报表**（收了多少、开销、屋主 / Owner 租金、管理费、本月净利）：只有 Boss / Admin（页面和 API 都挡）
- 屋主名字、管理费、Owner 租金、Owner 押金：只给 Boss / Admin，楼盘资料 API 给 Agent 时是空的
- 测试单位 Agent 看不到（第 9 条）
- 维修工单、师傅资料库（IC / passport）：只有 Boss / Admin（第 20 条）

## 14. 合同修改 — `src/lib/amendments.ts`（`rentForPeriod`、`feesForPeriod`、`describeChanges`）、`src/lib/amendmentServer.ts`（`applyAmendment`）

签了的合同要改（例如月租、到期日、每月固定费用），要租客在系统里**同意并签名**才生效，每一步都记下时间。

| 规则 | 函数 | 例子 |
|---|---|---|
| Admin 在合同页「✍️ 合同修改」开：写标题和说明（租客会看到），要的话勾系统要自动改的东西；合同要「生效中」，还没签好的合同用「编辑合同」 | `amendmentError` | |
| 送出后 email 租客；租客在「我的租约」看，按「同意并签名」（用合约上的签名，或重新签）或「我有问题」（Admin 收到 email） | — | |
| **租客签了才生效**；签的时间、设备、IP 都记下；签了不能取消（要改回去再开一份）；没签之前 Admin 可以取消（租客收到 email） | — | |
| **新月租**：从某个月起的月租单按新的数开（房租、车位各自可以改；车位 0 = 不再收），最早从预付那个月的下一个月开始；合同上原本的月租不改，所以**预付的那个月、押金、Agent 佣金照原本的** | `rentForPeriod`、`earliestRentMonth` | 月租 RM750，修改「从 3/2027 起 RM800」→ 2 月单 RM750、3 月起 RM800 |
| **新到期日**：合同的到期日换掉；合约上的租期（佣金用的月数）不变，合同页不再出黄色租期提醒 | — | |
| **每月固定费用**：从某个月起每个月多开一张单（名字 + 金额，例如清洁费 RM50）；同一个名字写金额 0 = 从那个月起停 | `feesForPeriod` | |
| 签的时候已经开了的月份：还没付的单跟着改（或开、或取消）；已经付了、部分付了、在审核的单照旧，email 告诉 Admin 自己调整 | `applyAmendment` | |
| 两份修改都改月租：看哪一份先开始（月份），同一个月看谁后签 | `rentForPeriod` | |
| 签了的修改印在合约后面（AMENDMENTS），有租客签名和时间 | — | |

## 15. 版面 — 管理层的版面是标准，Agent、租客一样

| 规则 | 在哪里 |
|---|---|
| **顶部**：每个身份都一样 —— 左边 🏠 Bliss Rooms（按了回自己的首页），右边语言；改密码、登出只在电脑版顶部，手机在「更多」 | `AppShell` |
| **手机底部**：4 个常用页 + 「更多」。管理层：首页 · 楼盘 · 租务 · 收款；Agent：首页 · 空房 · 合同 · 佣金；租客：首页 · 账单 · 报修 · 租约 | `MobileTabBar`、`AgentTabBar`、`TenantTabBar` |
| **「更多」是同一个页面**（`/more`）：分组的功能 + 我的资料、改密码、语言、公司户口、登出；Agent、租客还有新手导览、联系客服；Boss / Admin 有切换视角 | `MoreClient` |
| **页面标题**：标题 + 数量 + 一行说明，不用 emoji | `PageTitle`（`src/components/PageUI.tsx`） |
| **卡片**：白色圆角、淡阴影，跟首页一样；卡片里的小标题不用 emoji、不用紫色字 | `.card`（`globals.css`）、`CardTitle` |
| **选合同 / 分页**：一排圆形按钮，手机可以左右滑 | `PillSwitch` |
| **字体**：全部页面同一个 | `app-type` |
| **颜色**：生效中 / 完成 = 青色；等签名、要马上处理 = 红色；快到期、等别人 = 琥珀色；已经结束 = 灰色 | `PILL`（`src/components/Pill.tsx`） |
| 打印的文件（合约、收据、警告信、Payslip）照它们自己的格式 | — |

新页面、改页面都照这个；要改版面先问 Chloe。

## 16. 身份 — `src/lib/roles.ts`（`isBossUser`、`BOSS_USERS_WHERE`）、`src/lib/agents.ts`（`isAgentUser`、`AGENT_USERS_WHERE`）

| 规则 | 函数 | 例子 |
|---|---|---|
| 每个账号有一个主要身份：Boss / Admin / Agent / 租客 / Worker | — | |
| Admin 可以再打勾「也是 Boss」（股东）和「也做 Agent」：Admin 的工作照做，另外有 Boss 才有的权限、可以当负责 Agent 拿佣金 | `isBossUser`、`isAgentUser` | Lai Yi Xuan、Tan Phui Yian = Admin + 也是 Boss + 也做 Agent（Chloe 2/12/2026 定） |
| **只有 Boss 可以做的事，一律用 `isBossUser` 检查**（不要写 `role === "BOSS"`）；Agent 名单一律用 `isAgentUser` / `AGENT_USERS_WHERE` | `isBossUser` | |
| 「股东」= `isBossUser` 说是的人（Boss 首页的汇总、报销付款这些） | `isBossUser` | |
| 改了身份或打勾，下一个动作就生效，不用重新登入 | `getRealUser`、`proxy.ts` | |

## 17. 报销 — `src/lib/claims.ts`（权限、状态、类别、重复），`src/lib/claimServer.ts`（批准记支出、付款、email）

谁都用**自己的账号**报销；钱进 P&L 按**单据日期**。Chloe 2/12/2026 定。

| 规则 | 函数 | 例子 |
|---|---|---|
| 可以报销：Boss、Admin、Agent、Worker（租客不行）；报销人 = 登入的人 | `canSubmitClaims` | |
| **代报**：Boss / Admin 可以帮别人报，报销算那个人的（钱也付给他），系统记下是谁代报 | `canClaimForOthers`、`createdByName` | Tan Phui Yian 代 Ali 报 → 报销人 Ali，「Tan Phui Yian 代报」 |
| **批准 / 退回修改 / 拒绝**：股东（`isBossUser`），**自己的也可以批**（记录里写「自批」，活动记录看得到是谁）（Chloe 2/12/2026 定） | `canApproveClaim`、`SELF_APPROVE` = true | Tan Phui Yian 可以批自己的报销 |
| **记录已付款**：股东都可以，包括自己的（活动记录有记下）；日期必填，方式、户口、转账截图可不填 | `canPayClaim` | |
| 状态：待审批 → （退回修改 / 已拒绝）→ 已批准·待付款 → 已付款 | `ClaimStatus` | |
| 退回修改、拒绝一定要写原因；退回的改好重新提交，**编号不变**，回到待审批 | `statusAfterEdit` | CL-0005 退回 → 改好 → 还是 CL-0005，待审批 |
| 提交人自己改：只在待审批、退回修改的时候 | `submitterCanEdit` | |
| 股东改：什么状态都可以（已拒绝除外）；已批准、已付款的要写原因，改之前的资料留在那笔报销的记录里 | `bossEditNeedsReason`、`changedFields` | |
| 已批准的改了**金额** → 回到待审批，已记的支出删掉，要重新批；改别的 → 支出跟着改 | `statusAfterEdit` | |
| 撤回：待审批、退回修改、已拒绝的可以删（10 秒内可撤回）；已批准、已付款的不能删 | `canWithdraw` | |
| **批准 = 记一笔支出**（有单位 → 那个单位；没有 → 公司开销），P&L 月份 = 单据日期的月份 | `approveClaim`、`claimPeriodMonth` | 30/11 吃的饭，2/12 才报 → 算 11 月 |
| **一次提交多笔**：每笔有自己的单据、日期、单位、类别，各自一个编号；成功的照常提交，失败的留在表格显示原因可以重试；同一笔送两次不会变两笔（`clientKey`）；填的东西存在手机（草稿） | `MAX_CLAIMS_PER_BATCH` = 20 | |
| **一起批准 / 按人一起付款**：只能选同一个人的；每笔还是各自处理（各自的支出、P&L 月份）；一起付的有同一个付款编号（PB-xxxx） | `oneSubmitter`、`claimsTotal` | |
| 可能重复：同一张单据（单号，或 店名 + 日期 + 金额），或**同一个人 + 同一天 + 同金额** → 先提醒，确定才提交 | `findSameReceipt`、`sameDaySameAmount` | |
| 类别：维修、清洁、水费、电费、WiFi、招待、员工餐、交通、办公用品、其他（五金店的灯泡、工具算维修） | `CLAIM_CATEGORIES` | |
| 单据照片一定要有；日期、类别不预设（「— 请选择 —」），一定要自己选或从单据读出来 | — | |
| Email：提交后 → 其他股东（多笔一起提交只寄一封）；批准 / 退回 / 拒绝 / 付款 → 报销人 | `tellApprovers`、`tellOwner` | |
| 管理层首页：今日待办「报销等审批」「等付款」；股东看到「本月报销」（按单据日期，按人、按楼盘） | `getDashboardData` | |

## 18. 续约跟进 — `src/lib/renewalFollowUp.ts`（`renewalState`、`followUpDue`、`showOnRenewalList`、`agentSeesExpiring`、`followUpError`）

问租客要不要续约，每联系一次就记一条（在「续约管理」按「跟进」，或者合同页的「续约跟进」）；**最新的那一条就是现在的状况**。（第 17 条留给报销。）

| 规则 | 函数 | 例子 |
|---|---|---|
| 结果 6 种：等回复、考虑中、要续约（几个月）、不续约、公司不续、联系不到（Chloe 2/12/2026 定） | `FOLLOW_UP_STATUSES` | |
| 等回复、考虑中、联系不到 = 还在等，一定要填下次跟进的日期（考虑中 = 租客说几号回复），不能是过去的日子；默认 3 天后。联系日期不能是还没到的日子 | `followUpError`、`NEXT_FOLLOW_UP_DAYS` | 2/12 WhatsApp，等回复 → 5/12 再跟进 |
| 下次跟进的日期在合约到期之后：可以存，但会提醒 | `followUpWarning` | |
| 按「📱 WhatsApp」后先问「发了吗？」，按「发了」才记一条「等回复」（3 天后跟进，负责人照上一条或自己） | — | |
| 每条有负责人（Boss / Admin，默认是上一条的负责人或自己）：跟进日到了（或过了）还在等，首页「今日待办」会显示，负责人早上 8 点的 email 也会列出来；过了日期变红 | `followUpDue`、`dueFollowUps` | |
| 租客自己在系统按「我要续约」或交搬出表，也自动记成一条（方式 =「租客在系统登记」），不能改、不能删；要更正就再记一条新的 | `recordTenantAnswer` | |
| 现在的状况看最新那一条：要续约 → 要续约；不续约 / 公司不续 → 要搬走；等回复、考虑中、联系不到 → 跟进中；没有记录 → 未联系（以前租客在系统按的照旧算）；已经开了续约合同 = 要续约 | `renewalState` | |
| 「续约管理」列出：到期前 60 天到过期 10 天的，加上有跟进记录的。过期超过 10 天，还在等答复、或者要续约但还没开新合同的，**留到有结果为止** | `showOnRenewalList` | |
| Agent「空房」的「快到期」：60 天内到期的房，**租客要续约的不显示**；不续约、公司不续、租客交了搬出表的，不到 60 天也会显示 | `agentSeesExpiring` | |
| 跟进记录是公司内部的：只有 Boss / Admin 看得到，租客和 Agent 看不到 | `canFollowUp` | |

## 19. 水电项目（电费、冷气、洗衣烘干）谁付 — `src/lib/utilityDefaults.ts`（`contractUtilDefaults`、`CONTRACT_UTIL_FLAG`）

| 规则 | 函数 | 例子 |
|---|---|---|
| 合同上勾了的水电项目 = 租客要付（印在合约第 27 条）；没勾 = 公司承担 | `CONTRACT_UTIL_FLAG` | |
| 开新合同：**默认勾哪些跟楼盘走，个别单位例外**（`UTIL_DEFAULTS_BY_BUILDING`）。Agent 还是可以改 | `contractUtilDefaults` | 洗衣烘干：Pixel City（PXC）全部单位，**除了 09-06**；Midah Ria（MR）。电费：Cemara（PC）、Lumayan（TLA）、Lestari（PL）。其他楼盘都不勾（Chloe 3/12/2026 定） |
| 抄表开单页：合同没勾的租客显示「合同没包含，公司承担」，Admin 按「改成要付」（一间或全部）就改合同，从这次开单起要付 | `POST /api/contracts/[id]/utilities` | |
| 「设豁免」（按钮名）是另外一回事：合同要付，但 Admin 决定这个租客一段时间不用付（要写原因），显示青色「豁免…」 | `ExemptionSheet` | |
| 只影响还没开的单；已经开了的单不会自动改 | — | |

## 20. 维修工单 — `src/lib/workOrders.ts`（规则）、`src/lib/workOrderMessages.ts`（一键生成信息）、`src/lib/workOrderServer.ts`

照「Bliss Rooms 维修 SOP」（3/12/2026）做。每一单从报修到结案都在系统里：编号 M-2026-0001，只有 Boss / Admin 用。租客自己在系统报修（`MaintenanceRequest`）照旧，报修页按「开维修工单」就带过来。

| 规则 | 函数 | 例子 |
|---|---|---|
| 开单：Room code 从系统的房间选（不选房间 = 整个单位），不能手打；来源 = Tenant 报修 / 巡房 / 退房检查；报修日期不能是还没到的日子 | `POST /api/work-orders` | PXC250305 冷气不冷 |
| 状态：新单 → 等批准 → 等 permit → 已派工 → 等验收 →（返工 → 等验收）→ 已结案；没结案的可以取消（要写原因）。每一步记时间和谁做的 | `moveError`、`nextSteps` | |
| 内部维修不用报价、不用批准：新单直接去等 permit | `moveError` | |
| **紧急（第 1 级）可以先派工**，后补 permit 和报价（当天要写完整） | `moveError` | |
| 一单只有 1 个负责人（Boss / Admin）；Yi Xuan 没空由 Chloe 接手，改负责人有记录 | — | |
| **批准门槛**（设定里改，默认关）：关 = 负责人批；开 = RM300 以下负责人批，以上要负责人 + Chloe，RM1,000 以上还要至少 2 个报价。数目还没定，现在是 SOP 的参考数 | `approvalNeed`、`approvalState`、`approveError`、`DEFAULT_APPROVAL` | RM500 → Yi Xuan + Chloe；RM1,500 只有 1 个报价 → 不能批 |
| 「Chloe」= 设定里勾的人；没勾 = 主要身份是 Boss 的人 | `bigApproverIds` | |
| 批准只算那个报价金额：报价改了要重新批（已经在等 permit 的会退回等批准） | `approvalState` | |
| 批准齐了，等批准的单自动去等 permit | `POST …/approve` | |
| 坏的是 owner 的家具电器：标记「需要 owner 同意」，**owner 同意之前不能派工** | `moveError` | |
| 派工要：permit 已批准（或不需要）、开工日期和时间对 | `moveError` | |
| **开工时间**：星期一至五 9am–5pm，星期六 9am–1pm；星期天、那栋楼的公共假期不行 | `workTimeError` | 星期六 1pm → 不行 |
| **公共假期跟哪里**：1W、GT1 跟槟城，其他 KL；楼盘可以在设定改 | `holidayRegionOf` | |
| 公共假期名单在设定里加 / 删（已经放了 12/2026 和 2027 年 KL、槟城的；回教节日和 cuti ganti 要对照官方公布的） | `PublicHoliday` | |
| Permit 开工前 1 天申请：选了开工日期就提醒最迟哪天申请，来不及了变红 | `permitReminder` | 开工 8/12 → 最迟 7/12 申请 |
| 进出规定：楼盘设定里写的；没写照 SOP（PXC 每个 unit 最多 8 张卡；GT1 一定要有卡、保安不开） | `accessRulesOf`、`mustHaveCard` | |
| 师傅资料库：名字、IC / passport、车牌、电话、工种；开单选师傅，permit 资料自动带出来；做过工单的不能删，改停用 | `/api/contractors` | |
| 一键生成信息：马来文派工单、中文派工单、英文 tenant 通知（SOP 第 8 部分模板），临时密码不存系统，留 ____ 自己填 | `dispatchMalay`、`dispatchChinese`、`tenantNotice` | |
| 视频：报修 / 修前 / 修后，还有报价、收据。手机直接上传到文件存储（视频大），只有登入的人看得到 | `uploadWorkOrderFile`、`/api/blob/media` | |
| 送验收要有修后视频 | `moveError` | |
| **验收清单 8 项全部打勾才能结案**，还要填实际费用；没视频、没收据、tenant 付的没开账单（或没标记扣押金）→ 那一项不能打勾。返工要写原因，清单重新打 | `CHECK_ITEMS`、`checkItemBlocked` | |
| **内部维修收费**：头 30 分钟 RM30，之后每分钟 RM1，加材料费（记开始和结束时间自动算） | `internalLabourCost`、`internalTotal` | 45 分钟 → RM45；50 分钟 + 材料 RM12.50 → RM62.50 |
| 谁付钱：公司（正常损耗）或 Tenant（tenant 弄坏）。Tenant 付 → 「开账单给 tenant」（合同上开一张「其他」账单，跟合同页开账单一样，`issueBill`）或标记「从押金扣」 | `POST …/bill-tenant` | |
| **付款**：结案（验收过了）才记已付款。钱照 SOP 走报销（Tan Phui Yian 转账），报销批准就记支出 → 工单只记「已付款」和报销编号，**不会再记一次支出** | `POST …/pay` | |
| **提醒**：超过紧急程度的时限还没派工 = 逾期（第 1 级当天、第 2 级 2 天、第 3 级 7 天、第 4 级没有）；结案后第 7 天要问 tenant 有没有复发。列表、工单页、管理层首页「今日待办」都会显示 | `isOverdue`、`startDeadline`、`followUpDue` | 3/12 报修第 2 级，6/12 还没派工 → 逾期 |
| 列表筛选：状态、楼盘、负责人、紧急程度 | — | |
