/**
 * 联盟台的模块注册表。
 *
 * 页面只消费注册表，不在各处重复写角色判断。真实接入时，服务端应使用同一份
 * module key 做 API 权限校验，前端隐藏入口只负责改善体验，不能代替服务端授权。
 */
export type AllianceRole = "personal" | "team" | "provider" | "partner" | "admin";

export type AllianceModuleKey = "overview" | "services" | "procurement" | "materials" | "partners";

export interface ModuleAccessContext {
  role: AllianceRole;
  gameIdentityVerified: boolean;
  kookBound: boolean;
  partnerApproved: boolean;
}

export interface AllianceModuleDefinition {
  key: AllianceModuleKey;
  label: string;
  description: string;
  enabled: boolean;
  visibleTo: readonly AllianceRole[];
  requiresGameIdentity?: boolean;
  requiresKook?: boolean;
  requiresPartnerApproval?: boolean;
}

export const ALLIANCE_MODULES: readonly AllianceModuleDefinition[] = [
  {
    key: "overview",
    label: "总览台账",
    description: "查看身份、积分、交付和平台提示",
    enabled: true,
    visibleTo: ["personal", "team", "provider", "partner", "admin"],
  },
  {
    key: "services",
    label: "服务市场",
    description: "发布、拆分、接收和交付资源型服务",
    enabled: true,
    visibleTo: ["personal", "team", "provider", "partner", "admin"],
    requiresGameIdentity: true,
    requiresKook: true,
  },
  {
    key: "procurement",
    label: "团队采购",
    description: "管理团队批量需求和分批交付",
    enabled: true,
    visibleTo: ["team", "partner", "admin"],
    requiresGameIdentity: true,
    requiresKook: true,
  },
  {
    key: "materials",
    label: "材料与装备",
    description: "查询物品单位、材料和装备数量规则",
    enabled: true,
    visibleTo: ["personal", "team", "provider", "partner", "admin"],
  },
  {
    key: "partners",
    label: "合作伙伴",
    description: "管理注资、受限模块和平台结算快照",
    enabled: true,
    visibleTo: ["partner", "admin"],
    requiresPartnerApproval: true,
    requiresKook: true,
  },
] as const;

export function getModuleDefinition(key: AllianceModuleKey): AllianceModuleDefinition {
  return ALLIANCE_MODULES.find((module) => module.key === key) ?? ALLIANCE_MODULES[0];
}

export function canAccessModule(module: AllianceModuleDefinition, context: ModuleAccessContext): boolean {
  if (!module.enabled || !module.visibleTo.includes(context.role)) return false;
  if (module.requiresGameIdentity && !context.gameIdentityVerified) return false;
  if (module.requiresKook && !context.kookBound) return false;
  if (module.requiresPartnerApproval && !context.partnerApproved) return false;
  return true;
}

export function getVisibleModules(context: ModuleAccessContext): readonly AllianceModuleDefinition[] {
  return ALLIANCE_MODULES.filter((module) => canAccessModule(module, context));
}
