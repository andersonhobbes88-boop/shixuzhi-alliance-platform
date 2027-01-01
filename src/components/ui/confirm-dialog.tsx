"use client";

import * as React from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

export interface ConfirmOptions {
  title: string;
  /** 说明文字，可含「点了会怎样」；支持换行 */
  description?: string;
  /** 确认按钮文字，默认"确认" */
  actionText?: string;
  /** 取消按钮文字，默认"取消" */
  cancelText?: string;
  /** 破坏性操作（删除/下架/清空等）：确认按钮用红底 danger */
  danger?: boolean;
  /** 确认后回调（也可 await confirmDialog 返回值自行处理） */
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void;
}

type PendingItem = ConfirmOptions & {
  resolve: (v: boolean) => void;
};

let pendingRef: PendingItem[] = [];
let setCurrentFn: ((fn: (prev: PendingItem[]) => PendingItem[]) => void) | null = null;

/** 命令式确认：await confirmDialog({...}) 返回 true=确认 / false=取消/关闭 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    pendingRef = [...pendingRef, { ...options, resolve }];
    if (setCurrentFn) setCurrentFn((prev) => [...prev, pendingRef[pendingRef.length - 1]]);
  });
}

/** 全局挂载一次（放 root layout / 应用根），通过模块级命令驱动 */
export function ConfirmHost() {
  const [items, setItems] = React.useState<PendingItem[]>([]);
  React.useEffect(() => {
    setCurrentFn = (fn) => {
      setItems(fn);
      return [];
    };
    if (items.length === 0 && pendingRef.length > 0) {
      setItems(pendingRef);
    }
    return () => {
      setCurrentFn = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = items[0];
  const hasPending = items.length > 0;

  const settle = (v: boolean, onDone?: () => void) => {
    const target = current;
    setItems((prev) => prev.slice(1));
    pendingRef = pendingRef.slice(1);
    if (target) target.resolve(v);
    if (v && onDone) onDone();
  };

  return (
    <AlertDialog open={hasPending} onOpenChange={(open) => !open && settle(false)}>
      {current ? (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{current.title}</AlertDialogTitle>
            {current.description ? (
              <AlertDialogDescription className="whitespace-pre-line">
                {current.description}
              </AlertDialogDescription>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => settle(false, current.onCancel)}>
              {current.cancelText ?? "取消"}
            </AlertDialogCancel>
            <AlertDialogAction
              className={cn(
                current.danger &&
                  "bg-destructive text-destructive-foreground hover:bg-destructive/90"
              )}
              onClick={() => {
                settle(true, current.onConfirm);
              }}
            >
              {current.actionText ?? "确认"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}