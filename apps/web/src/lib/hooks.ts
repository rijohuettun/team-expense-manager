"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { AuthOptionsDTO, CategoryDTO, ProjectDTO, SessionUser, UserDTO } from "@tem/shared";
import { api } from "./api";

export const keys = {
  me: ["me"] as const,
  authOptions: ["auth-options"] as const,
  projects: (status = "all") => ["projects", status] as const,
  deletedProjects: ["projects", "deleted"] as const,
  categories: ["categories"] as const,
  users: ["users"] as const,
  transactions: (q: object) => ["transactions", q] as const,
  transaction: (id: string) => ["transaction", id] as const,
  dashboard: (q: object) => ["dashboard", q] as const,
};

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: () => api<{ user: SessionUser }>("/auth/me").then((r) => r.user),
    retry: false,
    staleTime: 5 * 60_000,
  });
}

export function useProjects(status: "all" | "active" | "closed" = "all") {
  return useQuery({
    queryKey: keys.projects(status),
    queryFn: () => api<{ items: ProjectDTO[] }>("/projects", { query: { status } }).then((r) => r.items),
  });
}

export function useCategories() {
  return useQuery({
    queryKey: keys.categories,
    queryFn: () => api<{ items: CategoryDTO[] }>("/categories").then((r) => r.items),
    staleTime: 5 * 60_000,
  });
}

export function useUsers() {
  return useQuery({
    queryKey: keys.users,
    queryFn: () => api<{ items: UserDTO[]; seatLimit: number; seatsUsed: number }>("/users"),
    staleTime: 5 * 60_000,
  });
}

/** Whether "Forgot password?" can email a link (an email service is set up on the server). */
export function useAuthOptions() {
  return useQuery({
    queryKey: keys.authOptions,
    queryFn: () => api<AuthOptionsDTO>("/auth/options"),
    staleTime: 10 * 60_000,
    retry: false,
  });
}

/**
 * Admin-only pages: members are sent to the dashboard and never see the page. The API refuses
 * their requests anyway; this keeps the screens out of sight. Returns true once it's safe to render.
 */
export function useAdminOnly(): boolean {
  const me = useMe();
  const router = useRouter();
  const isAdmin = me.data?.role === "admin";
  useEffect(() => {
    if (me.data && !isAdmin) router.replace("/");
  }, [me.data, isAdmin, router]);
  return isAdmin;
}

