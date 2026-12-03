"use client";

import { useQuery } from "@tanstack/react-query";
import type { CategoryDTO, ProjectDTO, SessionUser, UserDTO } from "@tem/shared";
import { api } from "./api";

export const keys = {
  me: ["me"] as const,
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
