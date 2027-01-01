# 联盟独立数据库边界

## 当前结论

`migrations/20270101_alliance_identity.sql` 和 `migrations/20270101_alliance_ledger_orders.sql` 已切换到 `alliance_members`。积分账户使用 `alliance_accounts`，台账 `account_id` 有外键约束，RPC 会在首笔写入时登记账户并拒绝不存在或停用的联盟成员。

认证、会话、注册、管理员权限和联盟积分目标校验已增加 `ALLIANCE_DB_MODE` 分支。`isolated` 模式读取 `alliance_members`、`alliance_member_levels`、`alliance_admin_audit_logs` 与联盟账户表，兼容模式继续保留旧 `public.members` 读写路径。旧交易站的订单、统计和其他后台模块仍可能读取 `public.members`，因此独立库上线前仍需按业务路由逐项回归，不能把本次认证迁移当成全站迁移完成。

## 迁移顺序

1. 新建独立库时执行 `20270101_alliance_catalog.sql`。
2. 执行 `20270101_alliance_core.sql`，创建 `alliance_members` 和 `alliance_accounts`。
3. 执行 `20270101_alliance_identity.sql`。
4. 执行 `20270101_alliance_ledger_orders.sql`。
5. 执行 `20270103_alliance_auth.sql`，为联盟成员补充认证、等级、账户显示和管理员审计字段，并创建联盟同意记录表。独立库没有旧会员表时，迁移会跳过兼容回填。
6. 已经执行过旧版 identity/ledger 的共享库，再执行 `20270102_alliance_isolation.sql`。该脚本会在 `public.members` 存在时复制最小身份字段，登记数字和 `member:<id>` 两类账户键，重新绑定联盟表外键，并安装只同步最小字段的注册触发器，不删除旧表。随后追加 `20270103_alliance_auth.sql` 完成认证字段迁移。

不要把旧交易站的 `20261216_operations.sql`、`20261217_frost.sql`、`20261218_materials.sql`、`20261219_bazaar.sql`、`20261220_terms.sql` 当成独立联盟库的前置迁移。它们引用 `public.members`、`orders` 等旧业务表。

## 认证安全拒绝策略

部署检查必须执行以下规则。

- `ALLIANCE_DB_MODE=isolated` 时，登录、会话刷新、管理员权限和注册代码必须走联盟表分支，应用不得降级到旧表，也不得创建“看似登录成功”的联盟会话。
- 运行时发现 `alliance_members` 或认证迁移字段不存在，认证接口返回 503「联盟认证迁移未完成」，不要返回 401 并让用户误以为密码错误。
- 运行时发现 `alliance_members` 或 `alliance_accounts` 不存在，身份、积分和订单接口返回 503「联盟数据库迁移未执行」，禁止写入台账或创建无主账户。
- 共享兼容模式可以保留 `public.members`，但只能通过 `20270102_alliance_isolation.sql` 做一次受控回填。不得让联盟接口在请求内回退读取旧表。
- 在完成角色权限回归、RLS 验证、旧订单/统计路由回归和备份恢复演练前，不发布 `ALLIANCE_DB_MODE=isolated`。

部署前请运行 `pnpm exec tsx scripts/preflight-alliance.ts --allow-missing-external` 做结构检查；设置 `ALLIANCE_DB_MODE=isolated` 时，preflight 会扫描认证与积分目标校验代码，发现旧会员表读取即返回阻断。

## 尚未覆盖

本轮已覆盖认证密码验证、会话 hydration、注册、管理员权限、联盟审计和积分接口目标成员校验。旧交易站订单、统计、通知收件人及其他后台读取仍可能使用 `public.members`，这些路径不属于本轮认证迁移。生产 Supabase 迁移、RLS、RPC 权限和真实数据回填尚未执行，本轮只做源文件、PGlite 和离线静态检查。
