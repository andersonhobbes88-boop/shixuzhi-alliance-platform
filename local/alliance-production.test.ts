import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  AllianceDomainError,
  InMemoryPointsLedger,
  claimProcurementQuantity,
  createProcurementOrder,
  createRating,
  quoteService,
  recordProcurementDelivery,
} from "../src/lib/alliance-domain/index";

const root = path.resolve(process.cwd());
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

// 业务边界
const ledger = new InMemoryPointsLedger();
ledger.issueFromSilver({ accountId: "production-user", silver: 30_000, sourceRef: "seed:1", memo: "测试发行", idempotencyKey: "seed:1" });
assert.equal(ledger.snapshot("production-user").balance, 3);
assert.throws(() => ledger.redeem({ accountId: "production-user", points: 1, silverValue: 10_000, sourceRef: "profit:1", memo: "现金收益", idempotencyKey: "profit:1", redemptionTarget: "profit" as never }), (error: unknown) => error instanceof AllianceDomainError && error.code === "POINTS_CANNOT_REDEEM_PROFIT");

let order = createProcurementOrder({ orderNo: "PROD-001", buyerId: "buyer-1", settlementMethod: "silver", lines: [{ id: "line-1", itemKey: "iron", name: "铁锭", quantity: 5, unitSilver: 10_000 }] });
order = claimProcurementQuantity(order, { lineId: "line-1", providerId: "provider-1", quantity: 3 });
assert.throws(() => claimProcurementQuantity(order, { lineId: "line-1", providerId: "provider-2", quantity: 3 }), /OVER_CLAIM|remaining/);
const assignment = order.assignments[0];
assert.throws(() => recordProcurementDelivery(order, "missing-assignment", 1), (error: unknown) => error instanceof AllianceDomainError && error.code === "ASSIGNMENT_NOT_FOUND");
assert.equal(quoteService(1_000_000).serviceFeeSilver, 30_000);
assert.equal(createRating({ orderId: order.id, raterId: "buyer-1", raterDisplayName: "需求方", targetId: "provider-1", targetRole: "provider", stars: 5, selectedTemplateIds: ["efficiency_on_time"] }).selectedTemplates.length, 1);

// 路由级门禁静态核验，防止后续重构时删除关键检查。
const orderRoute = read("src/app/api/alliance/orders/[id]/route.ts");
const accountIdentity = read("src/lib/alliance-domain/account-identity.ts");
assert.match(accountIdentity, /member:\$\{id\}/);
assert.match(orderRoute, /matchesMemberAccountId\(row\.buyer_id, session\.id\)/);
assert.match(orderRoute, /String\(assignment\.providerId\) !== String\(session\.id\)/);
assert.match(orderRoute, /isAssignedProvider/);
assert.match(orderRoute, /String\(assignment\.providerId\) === String\(session\.id\)/);
assert.match(orderRoute, /String\(assignment\.providerId\) !== String\(session\.id\)/);
assert.match(orderRoute, /updated_at/);
assert.match(orderRoute, /revision/);
assert.match(orderRoute, /只有平台管理员可以人工调整订单状态/);
assert.match(orderRoute, /alliance_complete_service_order/);
assert.doesNotMatch(orderRoute, /next = completeProcurementOrder\(order\)/);
const ordersRoute = read("src/app/api/alliance/orders/route.ts");
assert.match(ordersRoute, /scope === "provider"/);
assert.match(ordersRoute, /String\(assignment\.providerId\) === String\(session\.id\)/);
assert.match(ordersRoute, /priceMap\.set\(`\$\{row\.itemSourceKey\}\|`, priced\)/);
assert.match(ordersRoute, /Number\.isFinite\(value\)/);
assert.match(ordersRoute, /name: serverPrice\.name \|\| line\.name/);
const ratingRoute = read("src/app/api/alliance/ratings/route.ts");
assert.match(ratingRoute, /order\.status !== "completed"/);
assert.match(ratingRoute, /isProvider/);
assert.match(ratingRoute, /targetId !== "requester"/);
assert.match(ratingRoute, /targetRole/);
const pointsRoute = read("src/app/api/alliance/points/route.ts");
assert.match(pointsRoute, /targetMemberId/);
assert.match(pointsRoute, /targetAccountId/);
assert.match(pointsRoute, /targetMemberMatch/);
assert.match(pointsRoute, /p_account_id: targetAccountId/);
assert.match(pointsRoute, /目标会员不存在或已停用/);
const quoteRoute = read("src/app/api/alliance/quote/route.ts");
assert.match(quoteRoute, /checkRateLimit/);
assert.match(quoteRoute, /价格尚未同步/);
const migration = read("migrations/20270101_alliance_ledger_orders.sql");
assert.match(migration, /alliance_append_point_entry/);
assert.match(migration, /idempotency_key text not null unique/);
assert.match(migration, /allow_multiple_providers boolean/);
assert.match(migration, /max_providers integer/);
assert.match(migration, /min_claim_quantity bigint/);
assert.match(migration, /revision bigint/);
assert.match(migration, /min_claim_quantity <= 999999/);
assert.match(migration, /max_providers is null or max_providers <= 100/);
const workspace = read("src/components/alliance/alliance-workspace.tsx");
assert.match(workspace, /api\/alliance\/catalog\/items/);
assert.match(workspace, /api\/alliance\/orders\?scope=public/);
assert.match(workspace, /api\/alliance\/orders/);
assert.doesNotMatch(workspace, /const serviceRows/);
assert.doesNotMatch(workspace, /const procurementRows/);
assert.doesNotMatch(workspace, /const materialRows/);
assert.doesNotMatch(workspace, /const orderRows/);
assert.match(workspace, /选择接取数量/);
assert.match(workspace, /allowMultipleProviders/);
assert.match(workspace, /max=\{claimBounds\(claimTarget\)\.remaining\}/);
assert.match(workspace, /quantity < minimum \|\| quantity > remaining/);
assert.match(workspace, /remaining < minimum/);
assert.match(workspace, /action: "deliver"/);
assert.match(workspace, /登记服务交付/);
assert.match(workspace, /action: "complete"/);
assert.match(workspace, /确认完成/);
assert.match(workspace, /联系平台处理/);
assert.match(workspace, /评价服务者/);
assert.match(workspace, /评价需求方/);
assert.match(workspace, /fixed-template|固定模板/);
assert.match(workspace, /targetMemberId/);
const sidebar = read("src/components/alliance/alliance-sidebar.tsx");
assert.match(sidebar, /alliance:sidebar-open-groups/);
assert.match(sidebar, /openGroupsReady/);
assert.match(sidebar, /aria-expanded=\{isOpen\}/);
assert.match(sidebar, /handleGroupClick/);
assert.match(sidebar, /router\.push\(firstLink\[1\]\)/);
assert.match(sidebar, /collapsed && !mobileOpen/);
const slider = read("src/components/auth/slider-captcha.tsx");
assert.match(slider, /positionRef/);
assert.match(slider, /const currentX = positionRef\.current/);
const captchaRoute = read("src/app/api/auth/captcha/route.ts");
assert.match(captchaRoute, /status: 503/);
const houseStore = read("src/lib/house/store.ts");
assert.match(houseStore, /生产环境缺少 Supabase 连接配置/);
assert.match(houseStore, /数据库未部署 sx21 增量存储函数/);
assert.match(houseStore, /数据库权限或 RLS 策略拒绝访问/);
assert.match(houseStore, /数据源：\$\{bucket\}/);
assert.match(houseStore, /sx21 返回结构不兼容/);
const ticker = read("src/lib/house/ticker.ts");
assert.match(ticker, /if \(count > 0\) s\.seen/);
const bazaarRoute = read("src/app/api/bazaar/route.ts");
assert.match(bazaarRoute, /X-Alliance-Data-Degraded/);
assert.match(bazaarRoute, /X-Alliance-Data-Degraded-Reason/);
assert.match(bazaarRoute, /hasFreshSample/);
const publicMarket = read("src/components/calculator/public-market.tsx");
assert.match(publicMarket, /当前显示历史参考数据/);
// 登录页必须使用联盟台独立认证壳，防止部署时误把旧交易站页面带入新站。
const loginPage = read("src/app/login/page.tsx");
const registerPage = read("src/app/register/page.tsx");
const loginForm = read("src/components/auth/login-form.tsx");
assert.match(loginPage, /alliance-auth-shell/);
assert.match(loginPage, /@\/components\/auth\/login-form/);
assert.match(registerPage, /alliance-auth-shell/);
assert.match(registerPage, /initialMode="register"/);
assert.match(loginForm, /alliance-auth-card/);
assert.match(loginForm, /src="\/icon\.png"/);
assert.match(loginForm, /万事屋联盟台/);
assert.doesNotMatch(loginPage, /calculator-app|bazaar|交易平台|万事屋交易/);
assert.doesNotMatch(registerPage, /calculator-app|bazaar|交易平台|万事屋交易/);
const css = read("src/app/globals.css");
assert.match(css, /\.alliance-sidebar-nav\s*\{[\s\S]*overflow-y: auto/);
assert.match(css, /\.alliance-sidebar\.is-collapsed \.alliance-sidebar-nav > a > span/);
assert.match(css, /\.alliance-market-content,[\s\S]*\.alliance-workspace-content\s*\{[\s\S]*overflow-y: auto/);
assert.match(css, /\.workspace-menu-button\s*\{\s*display:\s*none/);
assert.match(css, /\.workspace-menu-button\s*\{\s*display:\s*inline-grid/);
assert.match(css, /\.alliance-market-hall \.market-top-menu \{ display: none; \}/);

console.log(`PASS production boundary audit, assignment=${assignment.id}, order=${order.orderNo}`);
