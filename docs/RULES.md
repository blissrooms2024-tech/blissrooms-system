# Bliss Rooms 系统规则总表

这个系统由 3 个 session 一起做：**Agent**、**租客**、**管理层**。
3 个 session 分开的，只是「谁看到什么页面、什么功能」。**计算和规则只有一套**，全部写在下面列出的函数里，3 边共用。

## 每个 session 都要遵守

1. **用到下面任何一条规则，一定 import 那个函数**，不要在页面或 API 里自己再写一次公式（就算只是「加 2 个月」「减已付」这种小算法）。
2. **要改规则，先问 Chloe。** 规则的最后决定在管理层 session；跟别的 session 有冲突，先跟 Chloe 说。
3. 规则改了，**3 样一起改**：那个函数、这份文件、`tests/rules.test.ts` 里的例子。
4. 开 PR 前跑 `npm run test:rules`。GitHub 上每个 PR 也会自动跑「Rules check」。跑不过 = 有规则被改了或改坏了。
5. 发现两个地方算法不一样：不要自己挑一个，改成都用这份文件里的函数，PR 里写清楚。

### 改数据库（`prisma/migrations`）— Chloe 9/12/2026 定

**所有 branch 的 Vercel preview 共用同一个 preview 数据库**（Neon branch「preview」），每次部署都先跑 `prisma migrate deploy`。一个 migration 在那里失败，**全部 branch 的 preview 都会卡住**（P3009）。9/12/2026 就这样卡了一个下午：维修工名单的 migration 要建 `Contractor` 表，preview 本来就有一个旧的同名空表，失败了，之后每个 session 都部署不了。

6. **改数据库的工作，同一时间只有一个 session 做。** 开工前先问 Chloe 现在有没有别的 session 在改数据库；有的话，等它的 preview 部署成功了才推自己的 migration。只改页面、计算、文字（没有新 migration）的 session 照常同时做、同时 preview。
7. **每个 migration 都要写成可以重跑**（跑到一半失败，再跑一次也不会出错）：
   - `CREATE TABLE IF NOT EXISTS`、`CREATE INDEX IF NOT EXISTS`、`ADD COLUMN IF NOT EXISTS`、`DROP ... IF EXISTS`
   - 新的 enum 类型用 `DO $$ BEGIN CREATE TYPE ...; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`
   - 外键用 `DO $$ BEGIN ALTER TABLE ... ADD CONSTRAINT ...; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`
   - 新表的名字先确认数据库里没有同名的旧表（preview 可能有正式版没有的旧表）
   - **migration 推上去之后就不要再改它的内容**（preview 已经跑过的会对不上）；要改就再开一个新的 migration
8. **谁的 migration 弄坏 preview，谁马上修**，不用等 Chloe 来问：preview 部署失败先看 Vercel 的 log；是自己的 migration → 在 preview 数据库清掉做了一半的东西，跑 `prisma migrate resolve --rolled-back <migration 名字>`，把 migration 改成可以重跑，重新部署；然后跟 Chloe 说其他 branch 要重新部署（没有 preview 数据库的连接，就写好要跑的 SQL，请 Chloe 在 Neon 的 SQL Editor 选「preview」branch 跑）。是别人的 migration → 跟 Chloe 说是哪一个、错误是什么，不要去改别人的 migration。
   - 上线前确认正式版数据库也不会撞到同样的问题（正式版跟 preview 不一定一样）。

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
- 管理层首页的「报价」选了房间，也按那个楼盘的规则算（`quoteDefaultsFor`），报价和后来开的合同一定一样。押金、费用默认照楼盘，报价时可以自己改（门卡几套、Admin Fee…）；报价可以出 PDF 发给租客（英文，`buildQuotePdf`，`src/lib/quotePdf.ts`），金额跟 WhatsApp 文字同一套（`computeQuote`）；PDF 和文字都大字提醒「转账备注一定要写房号（Room code）」
- **快速报价也开给 Agent**（Chloe 11/12/2026 定）：Agent「空房」页上面「快速报价」、每间房「报价」。Agent 只能报他看得到的房（空房 + 快到期，不含测试 / 装修中的单位，第 7、9、18 条，`getQuoteOptions({ forAgent: true })`），看不到别的 Agent 的名单
- 只影响新开的合同；已经开好的合同不变；续约照旧（押金带过去）
- 租期默认 12 个月（`CONTRACT_DEFAULT_RULES.tenureMonths`）
- **租什么**：开新合同先选「只租房间」「房间 + 车位」「只租车位」。**只租车位** = 车位当作合同的房间（`Room.isCarpark`），收 **车位租金 + 押金 + Admin Fee + 门卡押**（`CARPARK_ONLY_ITEMS`，`src/lib/billBreakdown.ts`）：押金、Admin Fee 默认 0，要收就自己填；没有水电押、Pro-rata、水电项目；车位合同上的房租单不算欠（不罚、不提醒、不发警告信，`billsStillOwed`）；预付租金 = 1 个月车位租金；每月只开车位单，不开房租单（`monthlyRentJob`）；佣金照第 6 条（月租 = 车位租金）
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
- **续约合同不用入住检查**（同一个租客、同一间房，没有搬进来）：租客步骤没有 Move-in 表，管理层首页「30 天内入住」不列，Agent「我的租客」当作已完成
- Agent 页面的「押金欠」、Agent 佣金的「等押金」都是这一个数

## 5. 总款 / 已收 / 还欠 — `computeBillBreakdown`（`src/lib/billBreakdown.ts`）；很多张合同用 `loadContractMoney`（`src/lib/contractMoney.ts`）

- 管理层、Agent、租客看到的「还欠」一定是同一个数（租客的「一次付清」也用这个数，不另外算）
- **押金、水电押金、门卡押金、Admin Fee**：要收的 = 合同上的金额。开账单只是「请付这笔」，不会多算一次。要多收，先在「编辑合同」改金额（开账单最多只能开还没付、还没开账单的部分）
- **房租、车位**：合同上的月租 = 预付的那个月；之后每个月的账单加上去
- **迟交罚款、电费、冷气、洗衣烘干、其他（清洁费这些）**：合同上没有金额，**开了账单多少就是应收多少**，一样算进总款 / 还欠（以前没算，罚款 RM30 不见）。没开过的不列出来（`BILLED_ONLY_ITEMS`）
- **已收** = 已确认的付款（Paid），**加上预收余额**。**等审核、被拒绝的交易单不算已收，也不算总款**
- **记在某一项下的钱 = 那一项的收费，不是多付**：例如续约行政费 RM200 记成 Admin Fee，Admin Fee 应收就变成 RM250 + RM200 = RM450（`itemLedger`：应收 = 合同金额、账单、已收 三个取最大）
- **续约行政费（`RENEWAL_FEE`）跟 Admin Fee 分开**：Admin Fee = 入住时的行政费（合同上的金额）；续约行政费（RM200，`FEES.RENEWAL`）是另外一项，合同上没有金额，**开了账单（或收了）多少就是应收多少**，开账单不受合同金额限制。不可退，算收入；逾期只提醒、不罚。以前记成 Admin Fee 的，在收款的账单 / 收款历史按「改成续约行政费」（Admin，金额不变；按错可以「改回 Admin Fee」）
- **预收余额拿去抵还欠，不另外放一格**：按 押金 → 水电押 → Admin Fee → 续约行政费 → 门卡押 → 车位 → 房租 → 电费 → 冷气 → 洗衣烘干 → 其他 → 迟交罚款 的顺序抵还欠的项目，所以 **还欠 = 总款 − 已收**；全部付清还有剩，才显示「多付 RMx」（下次开账单自动抵扣）（`computeBillBreakdown` 的 `offset`、`overpaid`）
  - 例（CT-0022）：总款 RM7,300（Admin Fee 含续约行政费 RM450），已收 RM5,800 + 预收余额 RM100 = RM5,900 → 还欠 RM1,400（12 月房租单 RM1,500 真正还欠 RM1,400）
  - 每张账单真正还欠多少 = `billsStillOwed` / `stillOwedOnBills`（`src/lib/contractMoney.ts`）：「未清账单」、管理层首页的未清 / 逾期、租客账单、提醒 email、罚款全部用这个数；抵完的单不列、不罚、不提醒
  - 租客上传交易单、「一起付」、Admin「标记已付」：记的已付金额 = 那张单真正还欠的数（抵掉的部分不会再算一次）
- **交易单一定要填金额**（Chloe 7/12/2026 定）：租客上传交易单（一张单、「一起付」、一次付清、冷气充值）**一定要先填转了多少钱**，才能选图片（`Payment.slipAmount`）
  - 审核：租客填的 = 还欠 → 直接批准；不一样或没填（旧的单）→ 卡片显示「租客填 RMx · 还欠 RMy」，批准时 Admin 要填**实际收到多少**（看银行）
  - 收到的钱按 `approveSlip` / `splitSlipMoney`（`src/lib/slipApproval.ts`）分：先付最旧的单，每张最多付到还欠的数；**不够** → 收到的部分记已付，那张单剩下的留着等租客再付（email 通知租客还欠多少）；**多了** → 先付这份合同其他还没付的账单（例如迟交罚款，最旧的先付；租客常常一笔转账付全部），再有剩才先问「可能重复」，确定的话记预收余额（Chloe 7/12/2026 定）
  - 例：房租单还欠 RM1,400，租客转 RM700 → 记已付 RM700，那张单还欠 RM700；转 RM1,500 → 付清，多 RM100 先付没付的罚款单，没有罚款单才记预收余额
- 收款都用 `allocateLumpSum`（Agent / Admin 一笔过收款、开合同时的 Booking、代金券）：按 押金 → 水电押 → Admin Fee → 续约行政费 → 门卡押 → 车位 → 房租 → 电费 → 冷气 → 洗衣烘干 → 其他 → 迟交罚款 分；有账单先付最旧的；钱只够付一张账单的一部分，那张账单就分成「已付的部分」和「剩下的」
- 一张账单的钱其实已经用别的收款记了：不罚迟交、不发警告信；下次收款时系统会把它整理掉（`planBillTidy`），总款 / 已收 / 还欠不会变
- 审核交易单时，那个项目如果已经付清（或批准了会多收），会先提醒「可能重复」
- 例：租客自己上传了 balance（等审核），Agent 也记了同一笔 → 还欠 0；审核那张交易单时提醒重复
- **不要用 `Contract.totalOutstanding`**：那是签约当天的快照（印在合约上），不是现在还欠多少
- **取消 + 没收 Booking**（`isBookingForfeited`、`src/lib/forfeit.ts`）：租客入住前取消，已经收到的钱没收、不退；那张合同 总款 = 已收、还欠 = 0，没付的账单一起取消（不罚迟交、不发警告信）

## 6. Agent 佣金 — `src/lib/commission.ts`、`src/lib/commissions.ts`、`src/lib/commissionPayout.ts`（发放、Receipt）

- 佣金 = 合约月数 ÷ 12 × 月租，**月租 = 房租 + 车位**（`autoCommission`、`commissionRent`；12 个月 = 1 个月租金；6 个月 = 一半；3 个月 = 3/12）
  - 例：房租 RM750 + 车位 RM150，租 12 个月 → 佣金 RM900；6 个月 → RM450
  - 已经发了的佣金金额不变（发的时候就锁住了）
- 月数 = 合约上的「租期」；没填才用第 1 条从日期算
- 只有新租客的新合同自动算：**入住日或租约开始日，其中一个在 1/12/2026 或以后**（`autoCommissionApplies`；租约 1/12 开始、提早几天入住的也算，Chloe 10/12/2026 定）；公司开的、续约、旧合同导入的没有
  - 例：入住 28/11、租约 1/12 开始（CT-0091）→ 算；入住、租约都在 11 月 → 不算
- 租客做完入住检查 + 押金（第 4 条）全部付清，才变「待发」
- 特别情况：在「Agent 佣金」页按「改金额」
- 用户资料以前的「佣金率」不用了
- **谁可以当负责 Agent**（签 Agent 那栏、拿佣金、进销售排行）= `isAgentUser` / `AGENT_USERS_WHERE`（`src/lib/agents.ts`）：账号有 Agent 身份的人（第 16 条）。所有 Agent 名单都用它，不要自己写 `role: "AGENT"`
- 用 Admin 身份开合同：默认是「公司」（没有佣金），也可以选负责 Agent；要自己当 Agent，切换到 Agent 身份再开
- 选了「公司」的合同一定是公司合同（就算开合同的 Admin 也有 Agent 身份），不算佣金、不进销售排行
- 有 Agent 身份的 Admin 的合同跟 Agent 一样：批准时不会变成公司合同，自己在合同页签 Agent 名，佣金照第 6 条算；自己开的合同自己批准也可以（Chloe 2/12/2026 定）
- **租客取消（按「取消 + 没收 Booking」）**：Agent 佣金 = 半个月租金（(房租 + 车位) ÷ 2；`forfeitCommission`），没有上限（按租金算，不看收了多少 Booking），马上「待发」，不用等入住和押金；不管哪天订的都算；公司开的、续约的没有

| 取消 + 没收 Booking（合同页「⚠️ 要小心」，Admin） | 函数 | 例子 |
|---|---|---|
| 只能在入住前：没有 Move-in 表；续约合同、旧合同导入的不行 | `forfeitPlan` | 已经入住 → 用「终止+没收押金」或「搬出」 |
| 一定要先收到 Booking；有交易单等审核要先审核 | `forfeitPlan` | 还没收到 → 先「收款」记下，或直接删除合同 |
| 按之前先看：收了多少（没收）、几张没付的账单会取消、Agent 佣金多少 | `forfeitPlan` | 房租 RM750 + 车位 RM150，收了 RM750 → 没收 RM750，Agent 佣金 RM450 待发 |
| 合同变「已终止」，房间放回空房；按错可以在活动记录「恢复」 | — | |
| 寄正式通知（email）给租客和 Agent：取消日期、没收多少（引用合约的 Earnest Deposit 条款）、不用再付；Agent 那封写佣金多少。公司开的合同不寄 Agent；已经寄出的 email「恢复」也收不回来 | `notifyTenantBookingForfeited`、`notifyAgentBookingForfeited`（`src/lib/mail.ts`） | |


**发放 + 佣金 Receipt**（Chloe 10/12/2026 定）— `src/lib/commissionPayout.ts`、`src/lib/commissionPayoutServer.ts`（`payCommissions`）

| 规则 | 函数 | 例子 |
|---|---|---|
| 谁可以发：Boss、Admin；会计只能看 | `canPayCommissions`、`canSeeAllReceipts` | |
| **按人发放**：选一个 Agent，列出他全部「待发」；默认勾**租约开始日在上个月底或以前**的，可以自己加勾、取消勾 | `tickedByDefault` | 10/12/2026 发：开始 30/11 的默认勾，1/12 的不勾 |
| 一次只发给同一个 Agent；**一次发放 = 1 次转账 = 1 张 Receipt**。原本的「发放」「批量发放」也走这个（只发一笔也有 Receipt） | `payCommissions` | 上个月 2 间房 RM700 + RM800 → 1 张 Receipt RM1,500 |
| 付款日期必填（不能是还没到的日子）；方式、户口、转账截图可不填 | — | |
| 每一笔：锁金额、变「已发」、发放日期 = 付款日期、记在那张 Receipt 上（`Contract.commPayoutCode`）、自动记一笔 COMMISSION 支出（P&L 月份 = 付款日期的月份，备注写 Receipt 编号） | `payCommissions` | |
| **Receipt 编号** = ACC + 年 2 位 + 月 2 位 + 那个月第几张 2 位，月份按付款日期；号码不会再用（撤销了也不收回） | `payoutCode` | 2026 年 12 月第 1 张 = ACC261201；2027 年 1 月第 3 张 = ACC270103 |
| **发放之前先给编号**：发放页先显示这张 Receipt 的编号，银行转账 reference 写这个编号（以后对账）；按确认时就用这个编号，别人先用了就要重新开（Chloe 12/12/2026 定，跟报销第 17 条一样） | `usePayCode`、`takePayCode` | |
| Receipt 写：编号、付款日期、付给谁（Agent 名字、银行、户口**只印最后 4 位**）、每一笔（合同、Room code、租期、月租、佣金）、合计、付款方式。打印照 Payslip 的格式 | `accountLast4`、`loadReceipt` | 户口 5123 4567 8901 → **** 8901 |
| 发放后 email 给 Agent（有 Receipt 链接）；Agent 在「我的佣金」看自己的全部 Receipt；Boss / Admin / 会计看全部 | `notifyAgentCommissionPaid` | |
| 「Agent 佣金」页最上面 **Payment Overview**：每个 Agent 一行（待发、等入住/押金、本月已发、今年已发），下面 Receipt 列表可以按 Agent、月份筛选 | — | |
| **撤销**：Boss / Admin 在活动记录按「恢复」→ 那张 Receipt 拿掉、佣金回到待发、支出删掉（email 收不回来） | `withActivity` | |

## 7. 快到期 — `RULES.EXPIRING_SOON_DAYS`（`src/lib/config.ts`）

- **60 天内到期** = 快到期：管理层首页、合同页、续约管理、Agent 空房、租客页面、租客提醒，全部用这一个数
- 楼盘页的房间格子：快到期的房间，格子角落有一个琥珀色小点。Boss / Admin 看到的 = 60 天内到期、还没开续约合同的（跟首页一样，`staffSeesExpiring`）；Agent 看到的 = 跟 Agent 空房、空房 Update 一样（`expiringRoomDates`、`agentSeesExpiring`，第 18、28 条）。都在 `expiringRoomCodes`（`src/lib/expiringRoomsServer.ts`）

## 8. 交租、逾期、罚款 — `src/lib/monthlyRentJob.ts`、`src/lib/lateFees.ts`（每天跑：`src/app/api/cron/late-fees/route.ts`）、`RENT_ARREARS`

- 每月 23 号自动开下个月的房租单（`vercel.json`），5 号到期（合约写 25 号前交、最迟 5 号）
- 哪个月开什么 = `monthlyRentAction`（`src/lib/rentSchedule.ts`）：第一个完整的月之前不开单（那个月是 Pro-rata）；新合同的第一个完整的月已经用预付租金付了（房租 + 车位），记成已付、不开单；之后每个月照常开单
  - 例：开始 2/12/2026 → 12 月不开单，1 月记「预付租金抵扣」，2 月开始开单
- **罚款只罚房租、车位**：过了到期日还没付，**每份合同每天 RM30**（合约：RM30 for each day of delayed payment），不管有几张单逾期（`billsToFine`、`FINE_PER_DAY`）
  - 例：房租和车位都逾期 → 一天还是 RM30，不是 RM60
  - **罚款加在同一张单上**（Chloe 7/12/2026 定）：每份合同只有一张还没付的「迟交罚款」单，每天加 RM30（第 1 天 RM30、第 2 天 RM60 …），租客一笔转账、一张交易单就付完全部天数（`fineBillPlan`）。以前一天一张、还没付的，系统下次罚的时候合并成一张。那张单已经上传交易单（在审核）或付了，之后的罚款开新的一张
  - 罚款单挂在那份合同最旧的一张逾期房租 / 车位单上；罚款本身不会再被罚
- **其他逾期的单只发提醒、不罚**：押金、水电押金、门卡押金、Admin Fee、续约行政费、电费、干衣机、冷气、其他 —— 逾期第 1 天提醒，之后每 3 天一次（`overdueActionFor`、`remindToday`）
- **合约结束了就不罚、不发信**：合同状态是搬走、终止、已续约、已到期，或者租客账号已经停用（到期后第 6 天，第 12 条）（`overdueJobApplies`）。还欠的钱退押金时扣（第 12 条）
- **到期提醒（还没罚之前）**：还没付的单（等租客上传、交易单被拒绝）email 租客，一个租客一封列出全部（`dueReminderFor`、`src/lib/dueReminders.ts`，每天跑：`src/app/api/cron/due-reminders/route.ts`）（Chloe 5/12/2026 定）
  - 到期前 3 天早上 10 点（每月 2 号）提醒一次
  - 到期当天早上 10 点提醒一次、**晚上 10 点最后提醒**（明天开始罚）
  - 已经付了（用别的收款记了）、在审核、合同结束、账号停用的不发；同一个提醒不会发两次
  - 「未清账单」选几笔 →「一键提醒（email）」马上发（Boss / Admin）
- **延期付款（突发情况）**：租客事先说这个月有突发情况（迟几天给、先给一半），Boss / Admin 在「未清账单」那张单按「延期」：选新的付款日期（要在原本的到期日之后）+ 写原因（Chloe 7/12/2026 定）
  - 账单的到期日换成新日期，**罚款、提醒、警告信、终止通知全部从新日期开始算**；原本的到期日、原因、谁批、哪天都记下，显示「延期：05/12 → 15/12 · 原因」（`Payment.extendedFrom`，`PATCH /api/payments/[id]` 的 `extend`）
  - 例：原本 5/12，延到 15/12 → 16 号起每天罚 RM30、17 号警告信（期限 20 号）、20 号终止通知
  - 系统自动 email 租客确认新日期，写明过了这天照合约罚款、寄警告信（书面记录）
  - 之前已经开了的罚款：延期时列出来，Admin 勾要不要一起撤销
  - 先给一半：先用「收款」记那一半（账单自动分成已付和剩下的），剩下的再延期
  - 可以「取消延期」，到期日改回原本的；原因只有 Boss / Admin / 会计看得到
  - 已经寄出的警告信 email 收不回来；Admin 可以删掉那封的记录，系统**不会**因为记录删了再寄一次（看 email 记录）
- **内部备注**：「未清账单」每一笔可以按「备注」写下跟进（例：租客说 7 号才付），显示在那笔账单下面，记下谁写、哪天写；搜索框也搜得到。只有 Boss / Admin 写，会计只看；租客、Agent 看不到。只是提醒自己，**不会停提醒信、不会停罚款**；清空 = 删掉备注（`Payment.adminRemark`，`PATCH /api/payments/[id]` 的 `remark`）
- **房租逾期自动警告信**（`src/lib/warningLetters.ts`，Chloe 7/12/2026 定）：用正式的「拖欠房租」模板（跟合同页手动寄的同一份），系统自动填逾期的月份、还欠的房租、期限
  - 第 2 天（7 号）**第一封**：期限 = 第 5 天（10 号）
  - 第 5 天（10 号）**终止通知**（NOTICE OF TERMINATION OF TENANCY）：合约终止，请租客 3 天内（13 号前）搬走、交回门卡和钥匙，之后封门卡、换锁，**押金没收**；同一天 email Admin。系统不会自己改合同状态，Admin 在合同页「终止 + 没收押金」
  - 两封最后都写明「系统自动生成，按租约发出，不用签名」（`AUTO_LETTER_NOTE`）；打印版也注明 System-generated、编号、日期；终止通知的抬头、email 标题是 Notice of Termination
  - 每份合同每个月，警告信、终止通知各寄一次；那天系统没跑，之后 2 天内补寄
  - 「未清账单」的备注不会停警告信（跟罚款一样）；已经付了（用别的收款记了）、合同结束、账号停用的不寄
- 逾期天数一律按马来西亚日期算（`daysOverdue`）

## 9. 测试单位、装修中的单位 — `src/lib/unitStatus.ts`

- 楼盘状态「Testing」= 测试单位：Agent 看不到它的单位和房间（`AGENT_VISIBLE_UNIT`、`AGENT_VISIBLE_ROOM`、`isTestUnit`）
- 楼盘状态「Setup」= 装修中（新单位进度还没开放出租，第 23 条）：Agent 一样看不到、不能开合同（`isAgentHiddenUnit`）；其他（代号、账单、P&L）照普通单位

## 10. 楼盘代号、单位号码、Room code — `src/lib/roomRef.ts`（`roomRef`、`unitRef`、`codeKey`）、`src/lib/codeCheck.ts`（`checkCodes`）

**每个楼盘一定要有代号、每个单位一定要有单位号码，每间房才有 Room code。合同、报销、维修、Agent 佣金、水电、采购、屋主账单都用这个代号，设了就固定。**

| 规则 | 函数 | 例子 |
|---|---|---|
| Room code = **楼盘代号-单位号码-房间号**，用横线分 3 段，单位号码本身的横线拿掉（Chloe 9/12/2026 定） | `roomRef` | PXC + 25-03 + 05 = PXC-2503-05；车位 PXC-2503-CP1；Cemara A-09-07 房 2 = PC-A0907-02 |
| 单位代号 = 楼盘代号-单位号码（报销、水电、采购、屋主账单这些整个单位的东西用它） | `unitRef` | PXC-2503 |
| **页面上只显示一个代号**：有 Room code / 单位代号就只显示它（系统编号放在提示里，电脑上鼠标指着看得到）；还没有代号的房间才显示系统编号 | `RoomRef`、`UnitRef` 的 `fallback` | 以前「PXC2503-01 PXC250301」→ 现在「PXC-2503-01」 |
| 搜索：有没有横线都找得到 | `codeKey`、`codeHit` | 打 PXC-2503-05、PXC250305、2503 05 都找到 PXC-2503-05 |
| **印出来、寄出去的也一样用 Room code**：收据、发票、警告信、租客自己的页面、全部 email（报修、账单提醒、报销、采购…）、水电群组信息、Payslip、P&L 导出（Chloe 9/12/2026 定） | `roomRefsFor`、`roomRefLabel`（`src/lib/roomRefServer.ts`） | 收据「Room: PXC-2503-05」 |
| **合约**：租客 **9/12/2026 以前签好的合约照旧**，印签的时候的系统编号；9/12/2026 起签的、还没签的，印 Room code。纸本签、导入系统的旧合同当作导入那天签 | `agreementRoomCode`、`AGREEMENT_ROOM_CODE_FROM` | 8/12 签的 → PXC-05；9/12 签的 → PXC-2503-05 |
| 楼盘代号 = 2 到 6 个英文字母或数字，每栋楼不一样 | `buildingCodeError`、`cleanBuildingCode` | PXC、NCS、1W |
| 单位号码统一写法 | `normUnitNo` | 9-6 → 09-06；a-9-7 → A-09-07 |
| 同一个楼盘里单位号码不能重复；全部房间的 Room code 不能重复（只差横线位置的也算重复：搜索时一样、容易看错） | `checkCodes`、`newClashes` | PC + A-09-07 = PC-A0907，PCA + 09-07 = PCA-0907 → 不可以 |
| 代号固定：楼盘代号、单位号码设了就不能清空；改楼盘代号，或改已经固定的单位（楼盘有代号 + 单位号码已存）的楼盘 / 单位号码，系统先说影响几间房、几张合同，确认了才改 | `unitCodeFixed` | |
| 房间已经有合同，房号就固定，不能改 | — | |
| 新开单位一定要选有代号的楼盘（或新楼盘 + 它的代号），一定要填单位号码 | — | PXC 的 25-03 → 系统编号 PXC-2503，房间 PXC-2503-01（系统编号就是 Room code）。以前开的单位系统编号不变（例如 PXC2503-01），页面上一样显示 Room code PXC-2503-01 |
| 单位还没有代号，不能加房间 | — | |
| 没有 Room code 的房间不能开新合同（测试单位除外） | — | |

- 在哪里看、在哪里设：「楼盘」页最上面的「🏷 代号检查」会列出没代号的楼盘、没单位号码的单位、没 Room code 的房间、重复的代号；楼盘代号可以直接在那里设，单位的楼盘和单位号码在「改楼盘 / 单位号码」设（Boss / Admin）
- 「单位资料」里的单位号码填了就锁住，要改去「改楼盘 / 单位号码」（系统会先提醒）
- 测试单位、停用的单位不用代号
- 已经定好的楼盘代号（Chloe 11/30、12/2 给的，系统会自动建议，`BUILDING_CODE_SUGGESTIONS`）：Pixel City Sentral = PXC、Nikka City Sentral = NCS、Majestic Maxim = MM、Pangsapuri Cemara = PC、Midah Ria = MR、Laman Midah = LMA、Golden Triangle 1 = GT1、1 World = 1W、名字有 Lumayan = TLA、Lestari = PL、Platinum Splendor = PS。其他新楼盘要自己给代号
- 谁可以改代号：有 Admin 权限的（Boss、Admin），改之前系统先提醒影响几间房、几张合同（Chloe 2/12/2026 定）
- 页面上一律用 `src/components/RoomRef.tsx` 显示（`RoomRef`、`UnitRef`、`BuildingCode`；打印报表用 `RoomRefText`、`UnitRefText`）。一行是用房间 / 单位来认的（合同、报销、维修、佣金、账单…）就加 `fallback`，**不要再在旁边印系统编号**；搜索框用 `useCodeText` 的 `roomSearch` / `unitSearch`（有没有横线都找得到）；文字里要代号用 `roomLabel` / `unitLabel`。不要自己拼代号
- 会计也看得到代号（报销、佣金、P&L 都用它）；租客只拿到自己合同的房间的代号
- 服务器那边（收据、发票、警告信、合约、email）一律用 `src/lib/roomRefServer.ts`，不要直接印 `roomCode`
- 「加房间」「编辑房间」填的是**系统编号**（Room code 自动组成，不用另外填）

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
- **报表**（收了多少、开销、屋主 / Owner 租金、管理费、本月净利）：只有 Boss / Admin，还有会计（只能看，第 20 条）（页面和 API 都挡）
- 屋主名字、管理费、Owner 租金、Owner 押金：只给 Boss / Admin，楼盘资料 API 给 Agent 时是空的
- **收租人**（单位资料「收租人名字」「收租人电话」，屋主不是自己收租才填）、收租户口：跟其他屋主资料一样只给 Boss / Admin。有填收租人的地方（单位资料、首页付屋主租金提醒）显示「付给：收租人」；没填 = 屋主本人（`ownerPayTo`，`src/lib/unitInfo.ts`）（Chloe 9/12/2026 要的）
- 测试单位、装修中的单位 Agent 看不到（第 9 条）
- **采购员、装修部**：看得到采购（第 24 条）、新单位进度（第 23 条，里面有那个单位的房间，只看）、报修（只看，不能开、不能改）、自己的报销。看不到合同、租客、收款、报表、屋主资料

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
| **手机底部**：4 个常用页 + 「更多」。管理层：首页 · 楼盘 · 租务 · 收款；Agent：首页 · 空房 · 合同 · 佣金；租客：首页 · 账单 · 报修 · 租约；会计：首页 · 导出 · P&L · 报销；采购员：采购 · 进度 · 报修 · 报销；装修部：进度 · 采购 · 报修 · 报销 | `MobileTabBar`、`AgentTabBar`（`STAFF_TABS`）、`TenantTabBar` |
| **「更多」是同一个页面**（`/more`）：分组的功能 + 我的资料、改密码、语言、公司户口、登出；Agent、租客还有新手导览、联系客服；Boss / Admin 有切换视角 | `MoreClient` |
| **页面标题**：标题 + 数量 + 一行说明，不用 emoji | `PageTitle`（`src/components/PageUI.tsx`） |
| **卡片**：白色圆角、淡阴影，跟首页一样；卡片里的小标题不用 emoji、不用紫色字 | `.card`（`globals.css`）、`CardTitle` |
| **选合同 / 分页**：一排圆形按钮，手机可以左右滑 | `PillSwitch` |
| **字体**：全部页面同一个 | `app-type` |
| **颜色**：生效中 / 完成 = 青色；等签名、要马上处理 = 红色；快到期、等别人 = 琥珀色；已经结束 = 灰色 | `PILL`（`src/components/Pill.tsx`） |
| **房间格子**（楼盘页，Chloe 9/12/2026 定）：一格一间房，颜色跟房间状态一样，每种再加一个记号，色弱的人也分得出：空房 = 实心红、已订 = 虚线框、维修中 = 斜线、储藏室 = 点线框、快到期 = 已出租的格子角落加琥珀色小点；车位是圆角的小格，空的车位一样是实心红。格子里的字 = Room code 的最后一段（05、CP1）。上面的筛选按钮同时是图例，按了只亮那一种；一个单位一整行可以按。电脑左边选楼盘，手机改成下拉选单 | `ROOM_CELL`（`src/lib/config.ts`）、`roomNo`（`src/lib/roomRef.ts`）、`src/app/(app)/units/UnitGrid.tsx` |
| **手机上固定在下面的按钮条**（例如勾了之后的「一起批准」「一起付款」）：放在底部菜单上面，不能被底部菜单盖住（`bottom-[calc(3.3rem+env(safe-area-inset-bottom))]`，电脑 `md:bottom-0`）；页面最下面留空位，最后一张卡不会被挡住（Chloe 12/12/2026 定） | `ClaimsClient` 下面那条 |
| 打印的文件（合约、收据、警告信、Payslip）照它们自己的格式 | — |

新页面、改页面都照这个；要改版面先问 Chloe。

## 16. 身份 — `src/lib/roles.ts`（`rolesOf`、`hasRole`、`isBossUser`、`BOSS_USERS_WHERE`）、`src/lib/agents.ts`（`isAgentUser`、`AGENT_USERS_WHERE`）、`src/lib/auth/session.ts`（`signInRole`、`withAccountRoles`）

一个账号可以有几个身份；登入后选一个，**只做那个身份的事**，要做别的就切换（4/12/2026 定）。

| 规则 | 函数 | 例子 |
|---|---|---|
| 身份有 8 种：Boss / Admin / 会计 Accountant / Agent / 租客 / Worker / 采购员 Purchaser / 装修部 Renovation。**一个账号可以有几个**（`User.roles`） | `rolesOf`、`hasRole` | Lai Yi Xuan、Tan Phui Yian = Boss + Admin + Agent |
| 谁设身份：Boss / Admin 在「用户」→ 编辑用户 / 加新用户，勾几个都可以（最少一个）。不能拿掉自己正在用的身份 | `normaliseRoles` | |
| 登入：只有一个身份 → 直接进那个身份的首页；几个身份 → 先到「选身份」页（`/choose-role`），选了才进 | `signInRole` | |
| **选了哪个身份，就只看到、只能做那个身份的事**（页面、菜单、API 都一样）；要做别的身份的事，在顶部（电脑）或「更多」（手机）按「切换身份」 | session 的 `role` | 用 Admin 身份不能批采购，要切换到 Boss；用 Admin 身份看不到「我的佣金」，要切换到 Agent；租客的页面只有用租客身份才看到 |
| **只有 Boss 可以做的事，一律用 `isBossUser(现在登入的人)` 检查** = 现在用的是 Boss 身份。例外：报销批准、记录付款，股东用 Admin 身份也可以（第 17 条） | `isBossUser`、`canApproveClaims` | |
| 「股东」名单（寄给所有 Boss 的 email、报销审批通知）= 账号有 Boss 身份的人，不管他现在用哪个身份 | `BOSS_USERS_WHERE`、`hasRole` | |
| 谁可以当负责 Agent（签 Agent 那栏、拿佣金、进销售排行）= 账号有 Agent 身份的人。Agent 名单一律用 `isAgentUser` / `AGENT_USERS_WHERE`，不要自己写 `role: "AGENT"` | `isAgentUser`、`AGENT_USERS_WHERE` | |
| **租客身份跟合同走**：谁成为合同的租客（开合同、续约），账号自动加上租客身份 | `ensureTenantRole`（`src/lib/tenantRole.ts`） | Agent 自己租一间房 → 他的账号多了「租客」，切换到租客看租约、账单 |
| 租客到期停用（第 12 条）、搬走：只有租客身份的账号 → 停用；还有别的身份 → 只拿掉租客身份，其他照用 | `runDeactivateExpiredTenants`、`move-out` | |
| 改了身份，下一个动作就生效，不用重新登入；正在用的身份被拿掉 → 只剩一个就用它，还剩几个就回去「选身份」 | `withAccountRoles`、`proxy.ts` | |
| **合并账号**：同一个人有两个账号（例如旧的 Worker 账号），Boss / Admin 在旧账号的用户资料按「合并到另一个账号」：先列出会搬什么，确定了才搬。维修工作（和算出来的薪水）、报销、待办、会议、续约跟进、合同、账单、佣金全部搬过去；身份加上旧账号的身份；新账号没有银行资料就抄旧的。活动记录（谁做了什么）不改。旧账号留着不删，之后再决定；按错可以在活动记录「恢复」 | `mergeUsers`（`src/lib/mergeUsers.ts`） | 旧 Worker yixuanlai666 → yixuanlai1：身份变成 Boss + Admin + Agent + Worker |
| 切换视角（Boss / Admin 看 Agent、租客、Worker 的画面）照旧；看几个身份的人时，看的是选的那个身份 | `resolveViewAs` | |

## 17. 报销 — `src/lib/claims.ts`（权限、状态、类别、重复），`src/lib/claimServer.ts`（批准记支出、付款、email）

谁都用**自己的账号**报销；钱进 P&L 按**单据日期**。Chloe 2/12/2026 定。

| 规则 | 函数 | 例子 |
|---|---|---|
| 可以报销：Boss、Admin、会计、Agent、Worker、采购员、装修部（租客不行）；报销人 = 登入的人。会计看得到全部报销，但只能改自己的、不能代报 | `canSubmitClaims`、`canSeeAllClaims` | |
| **代报**：Boss / Admin 可以帮别人报，报销算那个人的（钱也付给他），系统记下是谁代报 | `canClaimForOthers`、`createdByName` | Tan Phui Yian 代 Ali 报 → 报销人 Ali，「Tan Phui Yian 代报」 |
| **批准 / 退回修改 / 拒绝**：股东（账号有 Boss 身份）用 **Boss 或 Admin 身份**都可以（Admin 身份 Chloe 12/12/2026 加）；账号没有 Boss 身份的 Admin 不行。**自己的也可以批**（记录里写「自批」，活动记录看得到是谁）（Chloe 2/12/2026 定） | `canApproveClaims`、`canApproveClaim`、`SELF_APPROVE` = true | Tan Phui Yian 用 Admin 身份也可以批，自己的也可以；只有 Admin 身份的账号不能批 |
| **记录已付款**：股东都可以（Boss 或 Admin 身份，跟批准一样），包括自己的（活动记录有记下）；日期必填，方式、户口、转账截图可不填 | `canPayClaim` | |
| 状态：待审批 → （退回修改 / 已拒绝）→ 已批准·待付款 → 已付款 | `ClaimStatus` | |
| 退回修改、拒绝一定要写原因；退回的改好重新提交，**编号不变**，回到待审批 | `statusAfterEdit` | CL-0005 退回 → 改好 → 还是 CL-0005，待审批 |
| 提交人自己改：只在待审批、退回修改的时候 | `submitterCanEdit` | |
| 股东改：什么状态都可以（已拒绝除外）；已批准、已付款的要写原因，改之前的资料留在那笔报销的记录里 | `bossEditNeedsReason`、`changedFields` | |
| 已批准的改了**金额** → 回到待审批，已记的支出删掉，要重新批；改别的 → 支出跟着改 | `statusAfterEdit` | |
| 撤回：待审批、退回修改、已拒绝的可以删（10 秒内可撤回）；已批准、已付款的不能删 | `canWithdraw` | |
| **批准 = 记一笔支出**（有单位 → 那个单位；没有 → 公司开销），P&L 月份 = 单据日期的月份 | `approveClaim`、`claimPeriodMonth` | 30/11 吃的饭，2/12 才报 → 算 11 月 |
| **一次提交多笔**：每笔有自己的单据、日期、单位、类别，各自一个编号；成功的照常提交，失败的留在表格显示原因可以重试；同一笔送两次不会变两笔（`clientKey`）；填的东西存在手机（草稿）；提交成功的马上从草稿拿掉，已经在系统的（同一个 `clientKey`）打开报销页时也会从草稿拿掉（Chloe 12/12/2026） | `MAX_CLAIMS_PER_BATCH` = 20 | |
| **一起批准 / 按人一起付款**：只能选同一个人的；每笔还是各自处理（各自的支出、P&L 月份）；一起付的同一张付款单（以前是 PB-xxxx，照旧） | `oneSubmitter`、`claimsTotal` | |
| **付款单**（Chloe 12/12/2026 定）：每次记录付款（一笔或几笔一起）= 1 次转账 = 1 张付款单，编号 ECF + 年 2 位 + 月 2 位 + 那个月第几张 2 位，按付款日期；号码不再用（撤销也不收回） | `claimVoucherCode`、`claimVoucherPrefix`、`takeClaimVoucher` | 12/12/2026 第 1 张 = ECF261201 |
| **出钱之前先给编号**：记录付款的页面先显示这次的编号，银行转账 reference 写这个编号（以后对账）；按确认时付款单就用这个编号。别人先用了那个编号 → 不能存，要关掉再打开拿新的编号（银行 reference 也要改）。维修工钱 MNT（第 31 条）、Agent 佣金 ACC（第 6 条）一样 | `usePayCode`、`takePayCode`（`src/lib/payCode.ts`、`src/lib/payCodeServer.ts`） | |
| **收款人的银行户口名字、户口号码一定要有**（付款单要印）：没有的不能记录付款，先在「用户」补好；付款单记下付款那时候的名字、银行、户口名字、户口号码 | `payeeBankGaps`、`loadPayee` | |
| 付款单（英文 PAYMENT VOUCHER）写：编号、付款日期、从哪个户口付、付给谁（名字、银行、户口名字、户口号码）、每笔报销（编号、日期、类别、单位 / Room code、店名、金额）、合计、付款方式、银行参考号码。可以打印、存 PDF；报销卡片上「付款单 ECF…」按了打开。Boss / Admin / 会计看全部，收款人看自己的 | `/claim-vouchers/[code]`、`ClaimVoucherDocument`、`loadClaimVoucher` | |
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

## 20. 会计 Accountant — `src/lib/accounting.ts`（规则）、`src/lib/accountingExport.ts`（Excel）

会计是公司自己的员工，**只做账、报账：看和导出，不改任何资料**（只能改自己的报销）。公司现在是 Enterprise（报税用 Form B / P，按公历年）。Chloe 4/12/2026 定。

| 规则 | 函数 / 在哪里 | 例子 |
|---|---|---|
| 会计登入后的首页 = 财务总览；看得到：财务总览、会计导出、P&L、收入报表、未清账单、水电报表、Agent 佣金、报销、收据 | `MENUS.ACCOUNTANT`、`ROLE_HOME` | |
| **只能看**：会计身份送出的改资料请求（POST / PATCH / DELETE）一律挡掉；只有自己的报销（和撤回）、我的资料、登入 / 登出 / 切换身份可以 | `proxy.ts`（`ACCOUNTANT_WRITE_PATHS`） | 未清账单页没有删除按钮；要改请切换到 Admin |
| 看不到：合同、楼盘、开账单、批交易单、维修、用户、活动记录 | `proxy.ts`、各页面 | |
| **会计导出**（`/accounting`）：一个 Excel，选全年（默认）或一个月；跟 P&L 用一样的月份界线，收入、支出、净利跟 P&L 页一样 | `accountingRange`、`rangeBounds` | 2026 → 1/1/2026–31/12/2026 |
| **收入算哪个月**（单位月报、P&L、财务总览、收入报表、会计导出全部一样）：**房租、车位按账单的月份**，提早付、迟付都算那个月；押金、门卡押、Admin Fee、续约行政费、水电、罚款、其他按收款日期；没有账单月份的房租（例如开合同时收的预付租金）按收款日期。「预付租金抵扣」那一行不是收到的钱（开合同时已经收了），不算，不然那个月算两次（Chloe 10/12/2026 定） | `incomeMonth`、`incomeWhere`（`src/lib/incomeMonth.ts`） | 12 月房租 28/11 提早付 → 算 12 月；12 月房租 3/1 才付 → 还是算 12 月；押金 28/11 收 → 算 11 月 |
| 收款分 3 类：收入；押金、水电押金、门卡押金 = **押金（负债，欠租客的钱，不是收入）**；多付的钱 = 预收 | `receiptClass` | |
| 押金负债（期末）：还拿着 / 合约已结束要确认退了没有（系统还没有退押金功能，第 12 条）/ 续约带到新合同（不重复算）/ 没收 Booking（不用退，要算收入，P&L 还没算进去） | `depositState`、`depositOwed` | |
| Agent 佣金：每个 Agent 全年拿多少（按发放日期），给 CP58 用（3 月 31 日前给 Agent）；全年超过 RM100,000 → 明年付他的佣金要扣 2%（107D），导出会标出来 | `needsWht107D`、`WHT_107D_THRESHOLD` | RM100,000 → 不用；RM100,000.01 → 要 |
| 维修工钱：按付款日期，自己的师傅和外包，每人合计（支出明细、P&L 的维修支出是按完成那个月，第 21 条） | — | |
| SST：住宅出租不用收服务税；e-Invoice：年营业额 RM300 万以下不强制（2026 年 9 月 1 日起）。最后以 LHDN 为准 | — | |
| 还没做（以后再说）：印花税记录、关账 | — | |

## 21. 报修在哪里 — `src/lib/maintenanceArea.ts`（`maintenanceTarget`）、`src/lib/maintenanceServer.ts`（`locateMaintenance`）

Admin 开报修：选楼盘 → 单位 → 房间 / 区域。Chloe 5/12/2026 定。

| 规则 | 函数 | 例子 |
|---|---|---|
| 房间那栏列出**全部房间（空房也有）**，加上「整个单位」「公共区域（客厅、厨房、厕所）」；车位不列 | `maintenanceTarget`、`COMMON_AREA_CHOICE` | |
| 选了有租客的房间 → 报修单挂那份合同（租客在「报修」看得到） | `locateMaintenance` | |
| 选空房、整个单位、公共区域 → **不挂任何合同**（不会再自动挂到 01 号房），只记单位（和房间） | `locateMaintenance` | 以前选「整个单位」会挂到第一间有人住的房 |
| 「编辑」可以改报修在哪里（以前挂错房间的可以改回「整个单位」或「公共区域」）；改了就跟着新的房间重新找合同 | `PATCH /api/maintenance/[id]` 的 `location` | |
| 报修步骤：已提交 → 已受理 → 处理中 → **完成（待审核）→ 审核通过（已完成）**。员工师傅自己按「完成」；外包的由 Admin 在报修页按「完成（交去审核）」，检查好再按「审核通过 · 已完成」（5/12/2026 定） | `PATCH /api/maintenance/[id]` 的 `status` | |
| 租客自己报修照旧：一定是自己合同的房间 | — | |
| **记下谁开的**：每张报修记下开单的账号和用的身份（哪一个 Admin、租客、Agent），报修页卡片显示「开单：名字（身份）」。以前的报修从活动记录补上，找不到的显示「不知道（旧的报修）」（Chloe 8/12/2026 定） | `MaintenanceRequest.createdByName` | 开单：Tan Phui Yian（Admin） |
| **工钱什么时候算支出（像报销）**：报修「审核通过 · 已完成」、填了工钱，就记一笔维修支出到那个单位，**P&L 月份 = 完成那个月**，还没「出工钱」也算（支出明细写「待出钱」）；按「出工钱」只是记下付了（写「已出钱 日期」），不会再算一次。还没出钱之前改工钱、改单位、重新打开、取消、删除，支出跟着改或拿掉；出了钱就固定（工钱也不能改）。以前完成了还没记的，打开报修页（或每天系统跑）自动补上。还没完成就先出钱的，照旧算出钱那个月（Chloe 10/12/2026 定） | `maintenanceExpensePlan`、`syncMaintenanceExpense`（`src/lib/maintenanceExpense.ts`） | MR-0021 6/12 完成、工钱 RM15、还没出钱 → 12 月支出 RM15（待出钱）；出钱之后支出写「已出钱 日期 (MNT261201)」 |
| **报销页「维修工钱」分页**：外包待核对、待出钱（一个收钱的人一行）、付款单、全部工钱（待出钱的排前面，每张写报修编号、单位、做什么、师傅、工钱、完成日期、P&L 月份、出钱日期和付款单）；上面一格「维修待出钱」合计。Boss / Admin / 会计看得到；**Boss、Admin 可以出钱**（按人出工钱，第 31 条；会计只看）。报修页的「出工钱」也是走这个，只付一张也有付款单 | `GET /api/claims/maintenance-wages`、`POST /api/repair-payouts` | |
| 会计导出的「维修工钱」那一页照旧按付款日期（给师傅的钱、Payslip 用），支出明细、P&L 按完成那个月 | — | |

## 22. 共用电表怎么分（抄表开单）— `src/lib/utilitySplit.ts`（`splitUsage`、`sharedPayers`）、`src/lib/utilityBilling.ts`（`getTenancies`）

| 规则 | 函数 | 例子 |
|---|---|---|
| 房间自己的电表（冷气）= 那个月住那间房的人付；同一个月有两位住过，平分 | `splitUsage` | |
| 单位共用的电表（电费、洗衣烘干）：**一间有人住的房一份**；空房不算；月中入住或搬走也算一整份 | `splitUsage` | |
| 电费可以改成按人数分；洗衣烘干一定按房间 | `splitsByPeople` | |
| **几个人住**（Chloe 10/12/2026 定）：开新合同（房间）一定要选几个人住（1–10，没有默认）；只租车位不用。续约照旧合同的人数 | `occupantsError`（`src/lib/occupants.ts`） | |
| 以前的合同没填（当作 1 人）：租客一打开系统就跳出「这间房住几个人？」（每个租客页面都会，没有关闭按钮，**先填了才能做其他东西**；Admin 切换视角看的时候不跳），**租客填一次**；填了之后只有 Admin 改（合同页「几个人住」、抄表开单页的 +/−）。没确认的显示琥珀色「未确认」。系统也 email 租客请他填（每天早上 10 点跟付款提醒一起跑，每份合同只寄一次；寄失败第二天再试） | `occupantsNeeded`、`emailOccupantsAsks`（`src/lib/occupantsAskServer.ts`）、`canSetOccupants`（`POST /api/contracts/[id]/occupants`） | |
| **同一间房这个月换了租客（一个搬走、一个搬进来）只算一份**：算这个月住得比较久的那位；住一样久 → 算后面搬进来的。另一位共用电表不用付，页面写「同一间房：…这个月算 X 的」（Chloe 4/12/2026 定） | `sharedPayers` | PXC-2701 11 月洗衣烘干 RM63.95：6 间有人住，06 号房换了租客 → 6 份，每份 RM10.66（以前算成 7 份 RM9.14，06 号房收了两次） |
| 豁免、合同没勾的租客照样算一份，那份公司付，别人不会多付 | — | |
| Admin 还是可以「这个月不算他」或直接改金额 | `finalBills` | |

## 23. 新单位进度（装修部）— `src/lib/unitSetup.ts`（`SETUP_STEPS`、`tickError`、`untickError`、`startError`）、`/setups`

新单位从拿钥匙到开放出租，一张进度表，每一步打勾（日期、谁、备注、照片）（5/12/2026 定）。

| 规则 | 函数 | 例子 |
|---|---|---|
| 步骤固定 6 步：拿钥匙 / 交接 → 装修 / 维修 → 家具电器 → 清洁 → 拍照 → 开放出租 | `SETUP_STEPS` | |
| 谁开、谁打勾：装修部、Boss、Admin；采购员只看（看那个单位还要买什么、买了多少） | `canManageSetups`、`canSeeSetups` | |
| 只有新单位可以开：没有合同（草稿到快到期都算有）、不是测试 / 停用、同一个单位同时只有一张。单位要先由 Admin 在「楼盘」开好（楼盘代号、单位号码，第 10 条） | `startError` | 有租客的单位 → 不能开 |
| 开了之后单位变「装修中」（`Setup`）：**Agent 看不到、不能开合同**（第 9 条） | `unitStatusFor` | |
| 前面 5 步先后都可以；**开放出租要其他 5 步都做完，单位最少有一间房** | `tickError` | 还没拍照 → 不能开放出租 |
| 开放出租 → 进度表完成，单位改回 Active，Agent 看得到 | `setupStatusOf` | |
| 打错可以取消；已经开放出租了，要先取消「开放出租」（单位改回装修中）才能取消别的步骤 | `untickError` | |
| 过了「预计开放」日还没开放 → 红色「过了预计日期」 | `isSetupLate` | |
| 删除进度表（开的人、Boss / Admin）：还没开放的，单位改回 Active；10 秒内可撤回 | — | |
| 进度表里列出：那个单位的房间（只看，加房间还是 Admin 在「楼盘」做）、给这个单位的采购（已买多少、已批准待买多少），可以直接「申请采购」 | — | |

## 24. 采购（采购员）— `src/lib/purchases.ts`、`src/lib/purchaseServer.ts`、`/purchases`

先申请、Boss 批了才买；买了上传单据，系统自动记支出（5/12/2026 定）。

| 规则 | 函数 | 例子 |
|---|---|---|
| 谁可以申请、看全部采购：Boss、Admin、采购员、装修部 | `canUsePurchases` | |
| 申请：要买什么、明细、类别（家具电器、日用品/材料、维修、清洁、办公、其他）、预算、给哪里用（新单位进度 / 单位 / 公司）、几号前要；提交后 email 所有股东 | `PURCHASE_CATEGORIES`、`tellApprovers` | |
| **批准 / 退回修改 / 拒绝**：用 Boss 身份的人（`isBossUser`），自己的也可以（跟报销一样）；退回、拒绝一定要写原因，email 申请人 | `canApprovePurchases` | |
| 状态：待审批 → （退回修改 / 已拒绝）→ 已批准·待买 → 已买 | `PurchaseStatus` | |
| 申请人只在待审批、退回修改的时候改；退回的改好重新提交，编号不变，回到待审批。Boss / Admin 买之前都可以改；**批准了之后预算改高 → 回到待审批** | `canEditPurchase`、`statusAfterEdit` | 批了 RM500，改成 RM600 → 重新批 |
| **记录已买**：采购员、Boss、Admin；实付金额、单据日期、单据照片（一定要有）、店名、单号、哪个户口付 | `canRecordBought` | |
| 记录已买 = 记一笔支出（有单位 → 那个单位；没有 → 公司开销），P&L 月份 = 单据日期 | `purchaseExpenseFields`、`purchasePeriodMonth` | |
| 实付比预算多：照记，红色显示超出多少，email 通知股东 | `overBudget`、`tellOverBudget` | 预算 RM500，实付 RM520.50 → 超出 RM20.50 |
| 记错了：Boss「撤销已买」→ 支出删掉，回到已批准·待买 | — | |
| 删除：还没买的才可以（申请人、Boss / Admin），10 秒内可撤回 | `canDeletePurchase` | |
| **采购用公司的钱**（公司户口 / 公司卡）。自己垫钱的照旧用「报销」（第 17 条），不要两边都记 | — | |
| 管理层首页（Boss）：今日待办「采购等审批」 | `getDashboardData` | |


## 25. 维修工名单 — `src/lib/technicians.ts`（`canManageTechnicians`、`missingInfo`、`assigneeLabel`、`cleanScope`、`cleanCarPlates`）、`/technicians`

谁可以被派去修东西，分内部和外包；每个人都记下 **名字、电话、IC / Passport、银行、户口号码、负责什么**（Chloe 9/12/2026 要的）。

| 规则 | 函数 | 例子 |
|---|---|---|
| **内部** = 账号有 Worker 身份的人（第 16 条）。资料（电话、IC、银行）存在他的账号上，跟「用户」页同一份；「负责什么」存在 `User.repairScope` | — | Lai Yi Xuan、Tan Phui Yian |
| 加内部：在名单选一个员工账号 → 系统加上 Worker 身份（报修「在职员工」会列出他，他可以切换到 Worker 看自己的任务）。租客账号不能加 | `POST /api/technicians/internal` | |
| 移出内部 = 拿掉 Worker 身份，账号、以前的报修和薪水留着；只有 Worker 一个身份的账号要去「用户」停用 | `DELETE /api/technicians/internal/[userId]` | |
| **外包** = Contractor（公司 / 承包商，编号 CTR-xxxx），下面可以有**分包商**和**工人**（编号 CTW-xxxx），每个人各自的电话、IC、银行、负责什么。资料库表叫 `RepairContractor`、`RepairContractorMember`，跟 PR #57 维修工单的「师傅资料库」`Contractor` 分开 | `RepairContractor`、`RepairContractorMember` | Anson → 分包商：冷气师傅 A；工人：Ali |
| Contractor 名字不能重复（大小写当一样） | — | |
| 不再合作：用「停用」（报修指派不列出，名单里勾「显示已停用」还看得到）；删除会连下面的人一起删，10 秒内可撤回，以前的报修照样留着名字 | — | |
| 电话、IC、银行、户口名字、户口号码一定要有吗？不一定（可以之后补），缺的显示琥珀色「缺：…」；**出维修工钱之前一定要齐**，不齐不能出（第 31 条） | `missingInfo` | |
| 「负责什么」：常用的按一下（冷气、水喉、电工、隔间 / 装修、油漆…），没有的自己打；名单可以按工种筛选 | `REPAIR_SCOPES`、`cleanScope` | |
| **车牌**：每个人都可以记（Contractor、分包商、工人、内部员工），一个人可以有几个，按「+ 加车牌」加，可以删。去公寓做工申请 permit、登记停车用，只有 Boss / Admin 看得到（跟 IC、银行一样）。卡片上显示，搜索框也搜得到（Chloe 9/12/2026 要的） | `cleanCarPlate`、`cleanCarPlates` | |
| 车牌统一写法：大写、去掉空格和横线；同一个人重复的只存一次 | `cleanCarPlates` | `wrf 8100`、`WRF-8100` → `WRF8100` |
| **报修指派外包**：先选 Contractor，再选下面的分包商 / 工人（或「Contractor 自己做」）；不在名单的选「其他（手填名字）」 | `PATCH /api/maintenance/[id]` 的 `contractorCode`、`contractorMemberCode` | |
| 报修上记的名字 = 「Contractor · 那个人」，所以会计导出的维修工钱照人合计（第 20 条）；Contractor 改名、删除，以前的报修名字不变 | `assigneeLabel` | Anson Renovation · Ali |
| 谁看到：维修工名单（有 IC、银行）只有 Boss / Admin；报修页外包的电话只有 Boss / Admin 看到（采购员、装修部看不到） | `canManageTechnicians` | |

## 26. 屋主报表 Owner Payout Report — `src/lib/ownerReport.ts`（`unitTotals`、`reportTotals`、`managementFeeFor`、`paymentBucket`、`expenseSection`）、`src/lib/ownerReportServer.ts`、`/owner-reports`

帮屋主管理、抽管理费的单位（楼盘填了**屋主名字** + **管理费 %**），每个月给屋主一份 report（PDF，WhatsApp 发）。Chloe 9/12/2026 定。

| 规则 | 函数 | 例子 |
|---|---|---|
| **一位屋主一个月一份**：屋主名字一样（不分大小写、多余空格）的单位合在同一份 | `ownerKey` | Nikka 22-03 + Platinum C-26-21 同一位屋主 → 一份，第 1 页总数，之后一个单位一页 |
| **按那个月收到的钱算**：已确认（Paid）、付款日期在那个月（房租也按收款日期，跟 P&L 不一样：给屋主的钱要真的收到了才转，迟付的房租才不会漏掉，第 20 条） | `buildOwnerReportData`、`rangeBounds` | 9 月房租 2/10 才付 → 算进 10 月的 report |
| 房租 + 车位 → A 房间和租金；电费、冷气、洗衣烘干、其他 → B 其他收入；押金、水电押金、门卡押金 → E 押金进出；Admin Fee、续约行政费、迟交罚款 → 公司的，不进 report | `paymentBucket` | |
| **管理费只按 房租 + 车位 算 %**，水电、洗衣烘干这些代收的不抽；到仙 | `managementFeeFor` | 房租 RM6,000 × 15% = RM900（不是 RM6,530.30 × 15%） |
| 那个月记在这个单位的支出：水费、电费、WiFi → D 代付账单；代金券 → 公司的，不进；其他（清洁、维修、佣金…）→ C 管理费和服务 | `expenseSection` | |
| **押金全部转给屋主、屋主保管**：收到的押金加进 payout；退押金写负数，从那个月 payout 扣（系统还没有退押金功能，Admin 在草稿手动加一行） | `unitTotals` | 收 850 + 700，退 925 → 押金净额 +625 |
| Payout = 总收入（A + B）− C − D + E；每一步到仙，印出来一定加得起来 | `unitTotals`、`reportTotals` | |
| **每月 1 号早上 9 点**自动生成上个月的草稿（已经有的不重做）；也可以在页面按「生成草稿」 | `runOwnerReportJob`、`previousMonth`（`/api/cron/owner-reports`） | |
| 草稿可以改：租客、状态、金额、加减行、本月重点；「按系统重新生成」= 手动改的不见；改好按「确认」 | `canEditReport` | |
| 确认了才可以发：手机按「发 WhatsApp 给屋主」直接分享 PDF；电脑下载 PDF + 打开屋主的 WhatsApp。发了记下谁、哪天 | — | |
| 转账：填日期 + 参考号，PDF 第 1 页写 Transferred；没填写 Pending transfer | — | |
| 缺资料的单位（没有屋主名字、管理费 %、屋主 WhatsApp、楼盘代号 / 单位号码）列在屋主报表页，去 楼盘 → 单位资料 补 | `ownerUnitIssues` | |
| PDF 只印英文（中文会被拿掉），编辑时有提醒 | `pdfSafe`、`hasUnprintable` | |
| 谁：Boss / Admin 看、改、确认、发；会计只看 | `canSeeOwnerReports`、`canEditOwnerReports` | |

## 27. 待办、会议派待办、每月重复的待办 — `src/lib/todos.ts`、`src/lib/meetingAgenda.ts`（`agendaLines`）、`src/lib/todoRepeat.ts`（`repeatDueDay`、`firstRepeatMonth`、`repeatDueNow`）、`src/lib/todoRepeatServer.ts`（`issueRepeats`）

会议讨论出来的事，直接在系统里派给人，不用自己再写一张 to do list（Chloe 9/12/2026 定）。

| 规则 | 函数 | 例子 |
|---|---|---|
| 谁可以派待办给别人：Boss、Admin（可以派给员工名单上的任何人）；其他人只能加给自己 | `isManager`、`todoPeople` | |
| **负责人待确认**：Boss / Admin 可以先开没有负责人的待办，显示「负责人待确认」，列在「待办 → 团队」最上面，之后再选给谁。不算任何人的逾期，不寄 email | `Todo.ownerId` = 空 | 问 Jayden 转 Sdn Bhd → 待确认 |
| 改内容、删除：写这项的人、Boss、Admin。**改期限：再加上负责人自己**（别人派给你的，期限你可以改，内容不能改） | `canEdit`、`canEditDate` | Boss 派给 Yi Xuan，期限 9/12 → Yi Xuan 可以改成 15/12 |
| **会议 → 派待办**：会议页「会议内容」按「派待办」，会议内容（大家的备注，加上我正在写的）一行一项；编号、符号自动拿掉，「议程：」这种短标题、空行、重复的一行不列 | `agendaLines`、`cleanAgendaLine`、`sameItemKey` | 「1. 公司 6 jar 比例」→「公司 6 jar 比例」 |
| 每项选谁做（这次开会的人排前面，或「待确认」）和期限（可不填）；按一次全部派出，**一个人一封 email 列出派给他的全部**；派给自己的不寄 | `POST /api/meetings/[code]/todos` | |
| 会议派的待办记下是哪个会议（`Todo.meetingCode`），会议页「这次派的待办」列出谁做、期限、做好没有；已经派过的，下次派待办会写「已经派给 X」 | `meetingDetail` | |
| **每月重复的待办**：Boss / Admin 在「待办 → 团队」最下面开：要做什么、每个月几号、谁做（可以待确认） | `POST /api/todos/repeats` | Regular 打扫，每月 14 号，Yi Xuan |
| 每个月 1 号早上 8 点（`todo-reminders` cron）派出这个月的，**期限 = 那个月的那一天，月份比较短就用月尾**；负责人收到一封 email 列出这个月的全部 | `repeatDueDay`、`issueRepeats` | 每月 31 号 → 2 月是 28/2 |
| 新开的：这个月那一天还没过 → 马上派这个月的；已经过了 → 下个月 1 号才开始 | `firstRepeatMonth` | 9/12 开：每月 14 号 → 这个月马上派；每月 3 号 → 1/1/2027 开始 |
| 每个月只派一次（记下派到哪个月，`TodoRepeat.lastMonth`），系统跑两次也不会重复 | `repeatDueNow` | |
| 改、暂停、删除每月重复：Boss / Admin；只影响之后的月份，已经派了的待办照留 | `PATCH/DELETE /api/todos/repeats/[code]` | |
| 到期提醒照旧：到期那天早上 8 点还没打勾，email 负责人；每个星期一 Boss 收到团队逾期总表（待确认的不算） | `todo-reminders` | |

## 28. 空房 Update（发到 Agent WhatsApp 群）— `src/lib/vacancyUpdate.ts`（`vacancyText`）、`src/lib/vacancyUpdateServer.ts`（`loadVacancy`）、`/vacancy-update`

每天把空房排成 WhatsApp 的格式，Boss / Admin 复制发到 Agent 群，Agent 拿到第一手资料（Chloe 9/12/2026 要的）。

| 规则 | 函数 | 例子 |
|---|---|---|
| 列出：**现在空的房和空的车位**（`VACANT`，车位放在它那个单位下面）+ **快到期的房**（跟房一起租的车位一起列）（跟 Agent「空房」页同一个规则：60 天内到期，租客要续约的不列，租客说不续约的不到 60 天也列 —— 第 7、18 条） | `expiringRoomDates`（`renewalFollowUpServer.ts`） | |
| 快到期的房后面写**哪天开始可以入住** = 合约到期日的第二天 | `loadVacancy` | 到期 31/12/2026 → (1/1/2027) |
| 不列：已经有人订（`RESERVED`）、维修中、储物的房；测试、装修中、停用的单位；在设定里拿掉勾的单位 | `loadVacancy` | |
| **楼盘顺序**（Chloe 9/12/2026 定）：Pixel City → Nikka City → Midah Ria Condominium → Cemara → Lestari → Lumayan → Majestic Maxim → Platinum Splendor → 1 World → Golden Triangle 1；名单以外的（Laman Midah，再来其他 A–Z）放后面 | `VACANCY_BUILDINGS`、`compareVacancyBuilding` | |
| **同一个楼盘不管系统里怎样写，都合成一个**：先看楼盘代号，再看楼盘名字、单位名字、地址（单位还没放进楼盘也可以）；发出去用统一的名字 | `vacancyBuildingOf` | 1-World、One World → *1 World*；The Golden Triangle → *Golden Triangle 1*；Midah Ria Apartment → *Midah Ria Condominium* |
| 每个楼盘里：单位按层数（LVL，从单位号码读；有 Block 先写 Block）→ 房间号，车位放最后 | `vacancyText`、`levelOf` | A-09-07 → *Block A* / *LVL 09*；同一个 Block 的单位，*Block C* 只写一次，下面接 *LVL 12*、*LVL 14* |
| 房间那行 = 房号 + 房型（没写 Room 自动加）+ 有冷气加 with AC + 房租；车位 = Carpark + 车位号 + 车位租金（车位租金是 0 就用房租那栏，「加房间」加的车位租金存在那里） | `roomText`、`roomLine` | 03 Single Room with AC RM600 |
| 楼盘发出去的名字（不填 = 上面的统一名字）、Google Maps 链接、单位写在 LVL 后面的字（例：Mix Race Male Unit）在页面的「设定」改（Boss / Admin）；名字和链接跟着楼盘（`VacancyListing.key`），不是跟着系统里的楼盘资料 | `PUT /api/vacancy-update` | |

## 29. 上传照片、PDF 一律先压缩 — `src/lib/imageUpload.ts`（`readAsDataURL`、`readAsDataURLs`、`compressImage`、`isOversized`）、`src/lib/pdfCompress.ts`（`pdfToJpeg`、`pdfPagesToJpegs`）

系统里每一个上传照片、PDF 的地方（交易单、IC、合约、报修、报销、采购、新单位进度、抄表、佣金付款截图…），**在手机 / 电脑上先压缩才上传**，用的人不用自己压缩（Chloe 11/12/2026 定）。

| 规则 | 函数 | 例子 |
|---|---|---|
| 上传文件一律用 `readAsDataURL`（报销、采购那种拿链接的用 `uploadClaimFile`，里面也是它），不要自己读文件直接上传 | `readAsDataURL` | |
| 照片：转成 JPEG，最长边最多 1600px，一步步压到 500KB 以下（最小缩到 1024px）；本来就 300KB 以下、又不超过 1600px 的照片不动 | `compressImage` | 手机照片 3–5MB → 大约 200–500KB |
| PDF：最多前 3 页，变成 1 张压缩的图片（一页接一页）；压缩前最大 15MB；有密码、坏掉、读不到的 PDF：3MB 以下照原本上传，再大就请他截图 | `pdfToJpeg`、`MAX_PDF_BYTES` | 银行转账 PDF 2MB → 大约 150–400KB |
| 不是照片、不是 PDF 的文件：超过 3MB 不让上传 | `isOversized`、`MAX_UPLOAD_BYTES` | |
| 例外：公司印章要透明背景（PNG），压了会变白底，所以照原本上传，最大 3MB；旧合同导入的 Excel / CSV 不是照片，不用压缩 | — | |
| 新页面要上传文件：一定用上面的函数，不要另外写；要例外先问 Chloe，写进这一条 | — | |
| **维修工钱的报价单、收据**（第 31 条）：PDF **每一页都留**，每页压缩成一张图（不是只留前 3 页），最多 30 页；照片照上面压缩。师傅上传链接、报销 › 维修工钱 都用它 | `readAsDataURLs`、`pdfPagesToJpegs`、`MAX_ALL_PAGES` | 收据 PDF 4 页 → 4 张图 |

## 30. 屋主清单、公司付出去的押金 — `src/lib/ownerLedger.ts`（`groupOwners`、`leaseState`、`depositBackOn`、`depositTotals`）、`src/lib/ownerLedgerServer.ts`、`/owners`、`/deposits-out`

只看、不另外存：资料全部从单位拉过来（屋主名字、屋主押金在「编辑单位」；电话、收租人、租约日期、续约通知期在「单位资料」；门卡押金在「单位资料 → 门卡」；水电 / WiFi 押金在「单位资料 → 水电网户口」）。Chloe 9/12/2026 定。

| 规则 | 函数 | 例子 |
|---|---|---|
| **屋主清单**：屋主名字一样（不分大小写、多余空格，跟屋主报表同一个 `ownerKey`，第 26 条）的单位合一行；停用、测试单位不列 | `groupOwners`、`ownerKey` | 屋主 A 有 19-02、23-03 → 一行 |
| 每月付屋主 = 包租单位的屋主租金加起来；押金 = 包租单位的屋主押金加起来；代管单位显示管理费 % | `groupOwners`、`unitKind` | |
| 单位有填收租人：那个单位写「付给：收租人」；没填 = 屋主本人（第 13 条） | `ownerPayTo` | |
| **快到期** = 租约结束日在「续约通知期」之内（单位没填 = 90 天）；过了结束日 = 已到期；最急的排最前面 | `leaseState`、`OWNER_LEASE_NOTICE_DAYS` | 今天 9/12/2026、结束 28/2/2027、没填通知期 → 快到期 |
| **公司付出去的押金**：屋主押金（包租单位，停用的也列，到拿回来为止）+ 门卡押金（遗失的不算）+ 水电 / WiFi 押金 | `depositsOut` | |
| 几时拿回来：水电 / WiFi 有合约到期日用它，没有就用屋主租约结束日；门卡、屋主押金用屋主租约结束日 | `depositBackOn` | |
| 合计：总共、每一类、已到期应该拿回来的 | `depositTotals` | |
| 谁：屋主清单 Boss / Admin；押金清单 Boss / Admin / 会计（只看） | `canSeeOwners`、`canSeeDepositsOut` | |

## 31. 维修工钱：完成要齐、师傅上传链接、按人出工钱、付款单 — `src/lib/repairWages.ts`（规则）、`src/lib/repairWagesServer.ts`（`loadWageBoard`、`payRepairWages`、`loadVoucher`）

Chloe 11/12/2026 定。工钱什么时候算支出照第 21 条（P&L 按完成那个月），会计导出照旧按付款日期。

**完成之前要齐**（按「完成」「完成（交去审核）」时检查，不齐不能按，系统列出还差什么）

| 规则 | 函数 | 例子 |
|---|---|---|
| 修前照片：租客报修有照片就用租客的；没有 → 维修的人上传 | `completionGaps`、`hasTenantPhotos` | |
| 修后照片：一定要，维修的人上传 | `completionGaps` | |
| **外包的修前、修后照片暂时不强制**（师傅的上传链接还打不开，Chloe 12/12/2026 定）：有就传，没有也可以完成；要改回一定要，把 `OUTSOURCED_PHOTOS_REQUIRED` 改成 true | `OUTSOURCED_PHOTOS_REQUIRED` | |
| 外包：报价单、收据最少 1 样；有报价单要填报价金额，有收据要填实际金额 | `completionGaps` | 只有收据、没填实际金额 → 「还差：实际金额（收据上的）」 |
| 内部员工（IN_HOUSE）：不用报价单、收据，照片一样要 | `completionGaps` | |
| 已经完成（待审核 / 审核通过）的旧报修不用补；以前的单据（`invoiceUrl`）当作收据 | `receiptsOf` | |

**师傅上传链接**（外包，不用登入）

| 规则 | 函数 | 例子 |
|---|---|---|
| 一张报修一个链接，随机码（猜不到）；报修页按「WhatsApp 上传链接给师傅」，发给指派的人（维修工名单的电话）；再按一次是同一个链接 | `POST /api/maintenance/[id]/upload-link`、`newUploadToken` | |
| 上传：修后照片、修前照片（租客有就不用）、报价单、收据（分开传），每样可以几张照片或 PDF（最多 30 个） | `uploadSlotsFor`、`MAX_FILES_PER_SLOT` | |
| 上传前压缩（第 29 条）；报价单、收据的 PDF 每一页都留 | `readAsDataURLs` | |
| 页面只有：报修编号、Room code、做什么、楼盘和单位、指派给谁。没有租客名字、电话；师傅不填金额 | `GET /api/repair-upload/[token]` | |
| 报修「审核通过 · 已完成」（或取消）后链接失效；Admin 可以重发、作废（作废了再发 = 新的链接） | `uploadLinkOpen`、`DELETE …/upload-link` | |
| Admin 也可以自己上传：报修页按「自己去报销上传」→ 到 报销 › 维修工钱，那张报修已经打开 | — | |

**Admin 核对**（报销 › 维修工钱）

| 规则 | 函数 | 例子 |
|---|---|---|
| 师傅传的文件自动出现，Admin 可以加、换、拿掉 | `PATCH /api/maintenance/[id]/wage-files` | |
| 工钱 = 实际金额（有收据）；只有报价单 = 报价金额 | `wageFromFiles` | 报价 RM300、收据 RM320 → 工钱 RM320 |
| 两样都有、实际比报价多：照记，红色写多多少，email 全部股东（金额改了再寄） | `overQuote`、`notifyBossesRepairOverQuote` | 多 RM20 |
| 齐了按「存好 · 完成（交去审核）」，之后照旧在报修页「审核通过 · 已完成」 | — | |

**按人出工钱 + 付款单**（照第 6 条 Agent 佣金「按人发放 + Receipt」那一套）

| 规则 | 函数 | 例子 |
|---|---|---|
| 付给谁 = 报修指派给谁：Contractor 自己做 → Contractor；下面的分包商 / 工人 → 那个人；内部 → 那个员工。手填名字（不在维修工名单）的不能出，先加进名单再重新指派 | `payeeOf` | Anson Renovation · Ali → 付给 Ali |
| 「维修工钱」分页：审核通过的才进「待出钱」，一个收钱的人一行（几张报修、合计） | `payBlock`、`loadWageBoard` | |
| 收钱的人缺电话、IC / Passport、银行、户口名字、户口号码 → 不能出，写缺什么，去维修工名单补 | `missingInfo`（第 25 条） | |
| 选一个人 → 勾他的报修（默认全部）→ 填付款日期（不能是还没到的日子）、哪个户口付 → 一次出钱 = 1 次转账 = 1 张付款单 | `paidDayError`、`payRepairWages` | |
| 报修页不再一张一张「出工钱」：上面一个「维修待出钱 n · 去报销」按钮（n = 审核通过、有工钱、还没出钱的张数），按了到 报销 › 维修工钱（Chloe 12/12/2026 定） | `payBlock` | |
| 谁可以出：Boss、Admin；会计只看 | `canPayWages`、`canSeeWages` | |
| 出了钱：报修记已出钱（付款日期）、工钱不能改；支出（第 21 条）写「已出钱 日期 (MNT…)」，不会再算一次 | `syncMaintenanceExpense` | |
| 编号 MNT + 年 2 位 + 月 2 位 + 那个月第几张 2 位，按付款日期；号码不再用（撤销也不收回） | `voucherCode`、`voucherPrefix` | 11/12/2026 第 1 张 → MNT261201 |
| **出钱之前先给编号**：出钱页先显示这张付款单的编号，银行转账 reference 写这个编号（以后对账）；按确认时就用这个编号，别人先用了就要重新开（Chloe 12/12/2026 定，跟报销第 17 条一样） | `usePayCode`、`takePayCode` | |
| 付款单（英文 PAYMENT VOUCHER）：编号、付款日期、哪个户口付；付给谁（名字、Contractor、编号、IC / Passport、银行、户口名字、户口号码，出钱那时候的资料）；每张报修（报修编号、Room code、做什么、照收据 / 照报价、金额）；合计、付款方式；写「照片、报价单 / 收据存在系统」「系统生成，不用签名」。可以打印、存 PDF。Boss / Admin / 会计看得到 | `/repair-vouchers/[code]`、`RepairVoucherDocument` | |
| 撤销：Boss / Admin 在活动记录按「恢复」，回到待出钱 | — | |
