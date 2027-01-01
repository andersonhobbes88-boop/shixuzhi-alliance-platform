import "server-only";
import { sendAdminNotification } from "@/lib/data/notifications";

/**
 * 协议更新站内信：发给全体用户（含管理员，sendAdminNotification scope=all 内部批量插入）。
 * 供「发布时立即通知」与「历史版本补发通知」两个入口共用；返回送达人数。
 */
export async function notifyAgreementUpdate(input: {
  kind: string;
  version: number;
  title: string;
  summary: string | null;
  operator: { id: number; name: string };
}): Promise<number> {
  const summaryLine = input.summary ? `更新要点：${input.summary}` : "请前往个人中心查看协议全文。";
  const sent = await sendAdminNotification({
    scope: "all",
    title: `${input.title}已更新至 v${input.version}`,
    content: `${input.title}已更新至 v${input.version}。${summaryLine}（个人中心 →「我的协议」可查看你已签署的协议原文，签署记录不可修改与撤销。）`,
    link: "/account",
    severity: "important",
    senderId: input.operator.id,
    senderName: input.operator.name,
  });
  return sent ?? 0;
}
