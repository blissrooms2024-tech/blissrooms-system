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

## 2. 押金和费用 — `src/lib/contractDefaults.ts`（`CONTRACT_DEFAULT_RULES`）

- 押金 = 2 个月房租（**车位不算**）
- 水电押金 = 半个月房租
- 门卡 RM100（1 套）· Admin Fee RM200
- 预付租金 = 1 个月（房租 + 车位）
- 租期默认 12 个月
- 续约行政费 RM200、迟交 RM30/天、其他罚款：`src/lib/config.ts` 的 `FEES`
- 管理层首页的「报价」直接用这一份（`QUOTE_DEFAULTS` 从这里来），报价和后来开的合同一定一样

## 3. Pro-rata — `prorataFor`（`src/lib/contractDefaults.ts`）

- 打勾才收：入住日算到那个月尾 × (月租 ÷ 那个月的天数)，入住日要付
- 入住 15/10 → 15–31/10 = 17 天 × 月租/31

## 4. 押金（押金还欠）— `src/lib/billBreakdown.ts`（`DEPOSIT_ITEMS`、`depositsOwed`）

- **押金 = 押金 + 水电押金 + 门卡押金**
- 租客要付清才能自己填 Move-in 表（Admin 可以帮填）
- Agent 页面的「押金欠」、Agent 佣金的「等押金」都是这一个数

## 5. 总款 / 已收 / 还欠 — `computeBillBreakdown`；很多张合同用 `loadContractMoney`（`src/lib/contractMoney.ts`）

- 管理层、Agent、租客看到的「还欠」一定是同一个数
- **不要用 `Contract.totalOutstanding`**：那是签约当天的快照（印在合约上），不是现在还欠多少

## 6. Agent 佣金 — `src/lib/commission.ts`、`src/lib/commissions.ts`

- 佣金 = 合约月数 ÷ 12 × 月租（12 个月 = 1 个月房租；6 个月 = 一半；3 个月 = 3/12）
- 月数 = 合约上的「租期」；没填才用第 1 条从日期算
- 只有新租客的新合同（入住日 1/12/2026 或以后）自动算；公司开的、续约、旧合同导入的没有
- 租客做完入住检查 + 押金（第 4 条）全部付清，才变「待发」
- 特别情况：在「Agent 佣金」页按「改金额」
- 用户资料以前的「佣金率」不用了

## 7. 快到期 — `RULES.EXPIRING_SOON_DAYS`（`src/lib/config.ts`）

- **60 天内到期** = 快到期：管理层首页、合同页、续约管理、Agent 空房、租客页面、租客提醒，全部用这一个数

## 8. 交租、逾期、罚款 — `src/lib/monthlyRentJob.ts`、`src/app/api/cron/late-fees/route.ts`、`RENT_ARREARS`

- 每月 20 号自动开下个月的房租单，5 号到期（合约写 25 号前交、最迟 5 号）
- 过了到期日还没付：每天罚 RM30（电费、干衣机、冷气单只发提醒）
- 房租逾期第 2 天（7 号）自动发警告信；第 5 天（10 号）通知 Admin 考虑终止

## 9. 测试单位 — `src/lib/unitStatus.ts`

- 楼盘状态「Testing」= 测试单位：Agent 看不到它的单位和房间（`AGENT_VISIBLE_UNIT`、`AGENT_VISIBLE_ROOM`、`isTestUnit`）

## 10. Room code 和单位代号 — `src/lib/roomRef.ts`（`roomRef`、`unitRef`）

- Room code = 楼盘代号 + 单位号码 + 房间号，例 PXC250305；车位例 PXC2503CP1
- 单位代号 = 楼盘代号 + 单位号码，例 PXC2503（报销、水电、屋主账单这些整个单位的东西用它）
- 楼盘代号在「楼盘 → 🏷 楼盘代号」设定；楼盘没代号或单位没单位号码，就不显示
- 页面上一律用 `src/components/RoomRef.tsx` 显示（`RoomRef`、`UnitRef`、`BuildingCode`；打印报表用 `RoomRefText`、`UnitRefText`），搜索框用 `useCodeText` 让 Room code 也搜得到；不要自己拼代号

## 11. 恢复 / 撤回 — `src/lib/undo`（`withActivity` 自动记下，不用每个页面自己做）

- 每个改资料的 API 都要用 `withActivity` 包起来（本来就是这样）：它会记下这个动作改了哪些资料（`UndoJournal`），活动记录就可以按「恢复」改回去
- **系统所有的删除**（DELETE，或路径是 …/delete、…/force-delete）：下面自动弹出 10 秒「撤回」，不用每个页面自己加
- 恢复之前会检查：那些资料之后又被改过，就不恢复（不会盖掉之后的改动）；已经发出去的 email 收不回来
- 谁可以：Boss / Admin 随时在活动记录恢复；自己做的删除，2 分钟内可以自己撤回
- 资料库加了新的关系（连带删除 / 清空），要一起改 `src/lib/undo/schemaInfo.ts` — `tests/undo.test.ts` 会提醒
- 不要用 raw SQL、`createMany` 改资料：系统看不到，那个动作就不能恢复
- 记录保留 90 天
