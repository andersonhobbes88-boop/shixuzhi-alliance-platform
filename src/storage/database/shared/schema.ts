import {
  pgTable,
  serial,
  bigserial,
  timestamp,
  varchar,
  integer,
  numeric,
  text,
  jsonb,
  primaryKey,
  index,
  boolean,
  uniqueIndex,
} from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow(),
});

// 装备库：141 件装备的静态配方（名称、部位、两种材料及单件用量、神器 KEY）
// display_name：展示用全称（套装名+部位后缀，如「远征甲」「远征鞋」）；name 为套装/原名
export const equipment = pgTable("equipment", {
	id: serial("id").primaryKey(),
	category: varchar("category", { length: 32 }).notNull(),
	part: varchar("part", { length: 32 }).notNull().default(""),
	name: varchar("name", { length: 64 }).notNull(),
	display_name: varchar("display_name", { length: 64 }).notNull().default(""),
	alias: varchar("alias", { length: 64 }).notNull().default(""),
	material1: varchar("material1", { length: 8 }),
	amount1: integer("amount1").notNull().default(0),
	material2: varchar("material2", { length: 8 }),
	amount2: integer("amount2").notNull().default(0),
	artifact_key: varchar("artifact_key", { length: 64 }).notNull().default(""),
	artifact_amount: integer("artifact_amount").notNull().default(1),
	image_url: text("image_url").notNull().default(""),
	sort_order: integer("sort_order").notNull().default(0),
}, (table) => [
	index("equipment_category_idx").on(table.category),
	index("equipment_name_idx").on(table.name),
]);

// 原材料市价（望帝）：material = 木/铁/石/棉/皮；tier = T2.0 ... T5.2
export const materialPrices = pgTable("material_prices", {
	material: varchar("material", { length: 8 }).notNull(),
	tier: varchar("tier", { length: 8 }).notNull(),
	price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
	updated_at: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	primaryKey({ columns: [table.material, table.tier] }),
]);

// 神器价格：每个神器 KEY 在 T4 / T5 / T6 / T7 / T8 五个大等级的价格
export const artifactPrices = pgTable("artifact_prices", {
	artifact_key: varchar("artifact_key", { length: 64 }).primaryKey(),
	series: varchar("series", { length: 64 }).notNull().default(""),
	price_t4: numeric("price_t4", { precision: 14, scale: 2 }).notNull().default("0"),
	price_t5: numeric("price_t5", { precision: 14, scale: 2 }).notNull().default("0"),
	price_t6: numeric("price_t6", { precision: 14, scale: 2 }).notNull().default("0"),
	price_t7: numeric("price_t7", { precision: 14, scale: 2 }).notNull().default("0"),
	price_t8: numeric("price_t8", { precision: 14, scale: 2 }).notNull().default("0"),
	updated_at: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
});

// 应用设置：利润率等可调参数（key/value）
export const appSettings = pgTable("app_settings", {
	key: varchar("key", { length: 64 }).primaryKey(),
	value: text("value").notNull(),
	description: text("description"),
	updated_at: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
});

// 会员等级：决定加成率（售价=成本×(1+markup)）与可欠款额度
export const memberLevels = pgTable("member_levels", {
	id: serial("id").primaryKey(),
	name: varchar("name", { length: 32 }).notNull().unique(),
	markup: numeric("markup", { precision: 8, scale: 4 }).notNull().default("0.30"),
	creditLimit: numeric("credit_limit", { precision: 14, scale: 2 }).notNull().default("0"),
	sortOrder: integer("sort_order").notNull().default(0),
	active: boolean("active").notNull().default(true),
	rechargeThreshold: numeric("recharge_threshold", { precision: 18, scale: 2 }).notNull().default("0"),
	consumeThreshold: numeric("consume_threshold", { precision: 18, scale: 2 }).notNull().default("0"),
	isDefault: boolean("is_default").notNull().default(false),
	inPromotion: boolean("in_promotion").notNull().default(true),
	// 自定义等级图标：data URI（管理员上传），为空时前端按等级名回退内置 lucide 图标
	iconUrl: text("icon_url"),
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
	updated_at: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
});

// 会员标签（纯分类标记，不再联动会员等级）
export const memberTags = pgTable("member_tags", {
	id: serial("id").primaryKey(),
	name: varchar("name", { length: 32 }).notNull().unique(),
	color: varchar("color", { length: 24 }).default("#8E8E93"),
	// 已废弃：此列保留兼容（旧数据），功能上不再使用（标签不再绑定等级）
	linkedLevelId: integer("linked_level_id"),
	isRecycle: boolean("is_recycle").notNull().default(false),
	createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
});

// 会员/账号：可登录（login_name+password_hash）；role=admin/member
export const members = pgTable("members", {
	id: serial("id").primaryKey(),
	name: varchar("name", { length: 64 }).notNull().unique(),
	loginName: varchar("login_name", { length: 64 }),
	passwordHash: text("password_hash").notNull().default(""),
	plainPassword: text("plain_password").notNull().default(""),
	mustChangePassword: boolean("must_change_password").notNull().default(false),
	role: varchar("role", { length: 16 }).notNull().default("member"),
	levelId: integer("level_id"),
	// 等级是否为管理员手动指定：手动指定后仅阈值自动晋升可向上，不随其它操作改变
	levelManual: boolean("level_manual").notNull().default(false),
	note: varchar("note", { length: 255 }).notNull().default(""),
	balance: numeric("balance", { precision: 14, scale: 2 }).notNull().default("0"),
	active: boolean("active").notNull().default(true),
	// 核心超级管理员（店主=id=1）：拥有全部权限，唯一可进入管理员板块/授权管理员/配置敏感策略/查看审计
	isSuperAdmin: boolean("is_super_admin").notNull().default(false),
	// 非超管管理员的细粒度功能权限（ADMIN_PERMISSIONS 键数组）；超管恒为全部
	adminPermissions: jsonb("admin_permissions"),
	// 管理员自定义头像 icon（data URI，用于「管理员授权与权限」面板展示/自定义上传）
	adminIconUrl: text("admin_icon_url"),
	// 推广码（8 位大写字母数字，唯一）：会员在个人中心「个人信息」查看/分享；新会员注册时惰性生成
	promoCode: varchar("promo_code", { length: 16 }),
	// 邀请人 member_id：通过该会员的推广码/邀请链接注册而来（每笔消费 3% 作推广奖励充入邀请人余额）
	invitedBy: integer("invited_by"),
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
	updated_at: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	uniqueIndex("members_login_name_uniq").on(table.loginName).where(sql`login_name IS NOT NULL`),
	uniqueIndex("members_promo_code_uniq").on(table.promoCode).where(sql`promo_code IS NOT NULL`),
]);

// 会员-标签关联
export const memberTagMap = pgTable("member_tag_map", {
	memberId: integer("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
	tagId: integer("tag_id").notNull().references(() => memberTags.id, { onDelete: "cascade" }),
}, (table) => [
	primaryKey({ columns: [table.memberId, table.tagId] }),
]);

// 管理员模板：可自定义命名 + 权限集合 + 自定义 icon，用于给会员授权为管理员时快速套用
export const adminTemplates = pgTable("admin_templates", {
	id: serial("id").primaryKey(),
	name: varchar("name", { length: 64 }).notNull(),
	iconUrl: text("icon_url"),
	permissions: jsonb("permissions"),
	description: varchar("description", { length: 255 }).notNull().default(""),
	createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

// 账户流水：recharge 充值 / consume 消费 / refund 退款 / adjust 调账 / promo 推广奖励（消费 3% 发放与扣回）
export const memberTransactions = pgTable("member_transactions", {
	id: serial("id").primaryKey(),
	member_id: integer("member_id").notNull(),
	type: varchar("type", { length: 16 }).notNull(),
	amount: numeric("amount", { precision: 14, scale: 2 }).notNull(), // 正=入账，负=扣款
	balance_after: numeric("balance_after", { precision: 14, scale: 2 }).notNull(),
	order_id: integer("order_id"),
	operatorId: integer("operator_id"), // 操作人（留痕）
	operatorName: varchar("operator_name", { length: 64 }).notNull().default(""),
	remark: varchar("remark", { length: 255 }).notNull().default(""),
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	index("member_tx_member_idx").on(table.member_id),
]);

// 采购订单
export const orders = pgTable("orders", {
	id: serial("id").primaryKey(),
	order_no: varchar("order_no", { length: 32 }).notNull().unique(),
	buyer_name: varchar("buyer_name", { length: 64 }).notNull(),
	member_id: integer("member_id"),
	price_tier: varchar("price_tier", { length: 16 }).notNull().default("guild"),
	paymentMethod: varchar("payment_method", { length: 16 }).notNull().default("silver"), // silver 银币 / balance 储值
	levelId: integer("level_id"),
	levelName: varchar("level_name", { length: 32 }).notNull().default(""),
	markup: numeric("markup", { precision: 8, scale: 4 }).notNull().default("0"),
	operatorId: integer("operator_id"),
	operatorName: varchar("operator_name", { length: 64 }).notNull().default(""),
	total_cost: numeric("total_cost", { precision: 14, scale: 2 }).notNull().default("0"),
	total_price: numeric("total_price", { precision: 14, scale: 2 }).notNull().default("0"),
	charged: boolean("charged").notNull().default(false),
	source: varchar("source", { length: 16 }).notNull().default("manual"),
	// 已发放/当前应发的推广奖励（订单有效金额 × 3%，向下取整）；明细/整单取消后随差额补发或扣回
	promoReward: integer("promo_reward").notNull().default(0),
	status: varchar("status", { length: 16 }).notNull().default("pending"), // pending/processing/completed/cancelled
	remark: varchar("remark", { length: 255 }).notNull().default(""),
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	index("orders_buyer_idx").on(table.buyer_name),
	index("orders_member_idx").on(table.member_id),
]);

// 订单明细（每件装备的计算快照）
export const orderItems = pgTable("order_items", {
	id: serial("id").primaryKey(),
	order_id: integer("order_id").notNull(),
	equipment_id: integer("equipment_id").notNull(),
	equipment_name: varchar("equipment_name", { length: 64 }).notNull(),
	level: varchar("level", { length: 8 }).notNull(),
	quantity: integer("quantity").notNull(),
	material_cost: numeric("material_cost", { precision: 14, scale: 2 }).notNull().default("0"),
	artifact_cost: numeric("artifact_cost", { precision: 14, scale: 2 }).notNull().default("0"),
	cost_total: numeric("cost_total", { precision: 14, scale: 2 }).notNull().default("0"),
	price_total: numeric("price_total", { precision: 14, scale: 2 }).notNull().default("0"),
	status: varchar("status", { length: 16 }).notNull().default("active"), // active/cancelled
	refunded: boolean("refunded").notNull().default(false),
}, (table) => [
	index("order_items_order_idx").on(table.order_id),
]);

// 广告位 / 轮播图（单件计算右下角、AI 录单轮播）
export const banners = pgTable("banners", {
	id: serial("id").primaryKey(),
	title: text("title").notNull().default(""),
	imageUrl: text("image_url").notNull().default(""), // 图片地址（含 data URI）
	linkUrl: text("link_url").notNull().default(""), // 点击跳转链接
	position: varchar("position", { length: 32 }).notNull().default("calculator"), // 形态位置：calculator | cart | float
	pages: text("pages").notNull().default("all"), // 显示页面 CSV：calc,cart,loadout,recycle,account,admin,all
	intervalMs: integer("interval_ms").notNull().default(4000), // 轮播间隔 ms
	sortOrder: integer("sort_order").notNull().default(0),
	active: boolean("active").notNull().default(true), // 显示/隐藏
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	index("banners_position_idx").on(table.position),
]);

// 材料参考截图：每个材料一张，仅管理员可修改，用于支持 AI 截图识别材料及数量
// kind: raw 原材料库 / semi 半成品库（收购半成品时 AI 识别对照）
export const materialImages = pgTable("material_images", {
	material: varchar("material", { length: 16 }).notNull(),
	tier: varchar("tier", { length: 8 }).notNull().default(""),
	kind: varchar("kind", { length: 8 }).notNull().default("raw"),
	imageUrl: text("image_url").notNull().default(""),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [primaryKey({ columns: [table.material, table.tier, table.kind] })]);

// 材料回收单：会员批量提交材料明细，管理员审批确认后结付
export const recycleOrders = pgTable("recycle_orders", {
	id: serial("id").primaryKey(),
	memberId: integer("member_id").notNull(),
	memberName: varchar("member_name", { length: 64 }).notNull().default(""),
	orderNo: varchar("order_no", { length: 32 }).notNull().unique(),
	// 明细行：{material,tier,quantity,unitPrice,subtotal}[]
	lines: jsonb("lines").notNull().default([]),
	total: numeric("total", { precision: 14, scale: 2 }).notNull().default("0"),
	payoutMethod: varchar("payout_method", { length: 16 }).notNull().default("silver"), // silver 银币 / balance 充入余额（cash 现米已废弃，不再提供选项）
	// pending 待确认 / confirmed 已确认待完成 / done 已完成 / cancelled 已取消
	status: varchar("status", { length: 16 }).notNull().default("pending"),
	balanceApplied: boolean("balance_applied").notNull().default(false),
	operatorId: integer("operator_id"),
	operatorName: varchar("operator_name", { length: 64 }).notNull().default(""),
	note: varchar("note", { length: 255 }).notNull().default(""),
	// 交付信息：交付地点 / 可交付时间段 / 取消原因
	deliveryPlace: varchar("delivery_place", { length: 32 }).notNull().default(""),
	deliveryTime: varchar("delivery_time", { length: 64 }).notNull().default(""),
	cancelReason: varchar("cancel_reason", { length: 255 }).notNull().default(""),
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
	updated_at: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	index("recycle_orders_member_idx").on(table.memberId),
	index("recycle_orders_status_idx").on(table.status),
]);

// 配装方案：会员保存的装备栏配置（武器/头/甲/鞋/副手/背包/披风/坐骑/食物/药水/充能药油）
export const loadouts = pgTable("loadouts", {
	id: serial("id").primaryKey(),
	memberId: integer("member_id").notNull(),
	name: varchar("name", { length: 64 }).notNull(),
	// 固定标签枚举（LOADOUT_TAGS）：主T装/副T装/驱散位/.../其他
	tag: varchar("tag", { length: 32 }).notNull().default("其他"),
	description: text("description").notNull().default(""),
	isPublic: boolean("is_public").notNull().default(false),
	// 槽位：{ [slotKey]: { id: equipmentId, level } | null }
	slots: jsonb("slots").notNull().default({}),
	likes: integer("likes").notNull().default(0),
	dislikes: integer("dislikes").notNull().default(0),
	favorites: integer("favorites").notNull().default(0),
	// 最后一次被「一键加入采购单」的时间；公开方案连续 30 天未使用且收藏<50 自动取消共享
	usedAt: timestamp("used_at", { withTimezone: true, mode: "string" }),
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
	updated_at: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	index("loadouts_member_idx").on(table.memberId),
	index("loadouts_public_idx").on(table.isPublic),
]);

// 配装方案互动：点赞/点踩（同方案互斥）与收藏，每用户每方案每类一行
export const loadoutReactions = pgTable("loadout_reactions", {
	loadoutId: integer("loadout_id").notNull(),
	memberId: integer("member_id").notNull(),
	kind: varchar("kind", { length: 16 }).notNull(), // 'like' | 'dislike' | 'favorite'
	created_at: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [primaryKey({ columns: [table.loadoutId, table.memberId, table.kind] })]);

// 管理员操作审计日志：记录所有后台变更动作，长期留存（不自动清理）
export const adminAuditLogs = pgTable("admin_audit_logs", {
	id: bigserial("id", { mode: "number" }).primaryKey(),
	adminId: integer("admin_id"),
	adminName: varchar("admin_name", { length: 64 }).notNull().default(""),
	action: varchar("action", { length: 64 }).notNull(),
	targetType: varchar("target_type", { length: 32 }).notNull().default(""),
	targetId: varchar("target_id", { length: 64 }).notNull().default(""),
	detail: jsonb("detail"),
	ip: varchar("ip", { length: 64 }).notNull().default(""),
	createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow(),
}, (table) => [
	index("admin_audit_admin_idx").on(table.adminId, table.createdAt),
	index("admin_audit_created_idx").on(table.createdAt),
]);

// 敏感操作策略：每个管理员动作是否需要输入敏感操作密码（核心管理员可配置）
export const sensitivePolicies = pgTable("sensitive_policies", {
	actionKey: varchar("action_key", { length: 64 }).primaryKey(),
	label: varchar("label", { length: 128 }).notNull().default(""),
	requireSensitive: boolean("require_sensitive").notNull().default(true),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow(),
	updatedBy: integer("updated_by"),
});
