/* Projects domain — personal projects with linked tasks and optional spatial
   workspace association. Archive is the only automated terminal state. */

import { personalStore } from "./store";
import type { Project, ProjectStatus } from "./types";

let seq = 0;

export function newProjectId(): string {
  seq += 1;
  return `proj-${Date.now().toString(36)}-${seq}`;
}

export async function createProject(
  input: { name: string; description?: string; workspaceId?: string }
): Promise<Project> {
  if (!input.name.trim()) throw new Error("project name is required");
  const project: Project = {
    id: newProjectId(),
    name: input.name.trim(),
    description: input.description?.trim(),
    status: "active",
    workspaceId: input.workspaceId,
    taskIds: [],
    createdAt: Date.now(),
  };
  await personalStore.saveProject(project);
  return project;
}

export async function setProjectStatus(id: string, status: ProjectStatus): Promise<Project | null> {
  const project = await personalStore.listProjects().then((ps) => ps.find((p) => p.id === id));
  if (!project) return null;
  const updated: Project = { ...project, status };
  await personalStore.saveProject(updated);
  return updated;
}

export async function listProjects(): Promise<Project[]> {
  return personalStore.listProjects();
}

export async function deleteProject(id: string): Promise<void> {
  await personalStore.deleteProject(id);
}

export function projectProgress(project: Project, taskStatus: Map<string, "open" | "done" | "cancelled">): number {
  if (project.taskIds.length === 0) return 0;
  let done = 0;
  for (const id of project.taskIds) if (taskStatus.get(id) === "done") done += 1;
  return done / project.taskIds.length;
}

/** Attach a task to a project (audited by the store). */
export async function linkTaskToProject(projectId: string, taskId: string): Promise<Project | null> {
  const project = await personalStore.listProjects().then((ps) => ps.find((p) => p.id === projectId));
  if (!project) return null;
  if (project.taskIds.includes(taskId)) return project;
  const updated: Project = { ...project, taskIds: [...project.taskIds, taskId] };
  await personalStore.saveProject(updated);
  return updated;
}