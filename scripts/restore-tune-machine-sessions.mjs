import path from 'node:path';
import { writeJsonAtomic } from '../src/core/fs-atomic.mjs';

const targetDir = 'C:/Users/lukas/Projects/thetunemachine_agy/.solony/sessions';

const sessions = [
  {
    conversationId: 'b1c3058f-ec4e-4487-a975-a8ca7db86007',
    tier: 'ATOMIC',
    title: '[R1.4] Van Morrison & The Caledonia Soul Orchestra',
    summary: '[R1.4] Van Morrison & The Caledonia Soul Orchestra',
    annotationTitle: '[R1.4] Van Morrison & The Caledonia Soul Orchestra',
    roadmapItemId: 'R1.4',
    clusterId: null,
    issue: null,
    workspaceRoot: 'C:/Users/lukas/Projects/thetunemachine_agy',
    worktreePath: 'C:/Users/lukas/Projects/thetunemachine_agy/.solony/worktrees/r1-4-r1-4-van-morrison-the-caledonia',
    isLinkedWorktree: true,
    git: {
      branch: 'feat/r1-4-r1-4-van-morrison-the-caledonia',
      uncommittedFiles: 0,
      lastCommit: 'c7b25d8',
      aheadCount: 1,
      isMerged: false
    },
    isWorking: true,
    status: 'IN_PROGRESS',
    lastEvent: 'ToolExecution',
    progress: {
      percent: 75,
      source: 'AGENT_ESTIMATE',
      reason: 'Completed Stage 6 (Promo Copy, Studio Desk Background & Thumbnail Rendering).'
    },
    createdAt: '2026-11-10T13:06:32.000Z',
    updatedAt: new Date().toISOString()
  },
  {
    conversationId: '168bb840-9840-4669-a400-9e374a466e09',
    tier: 'ATOMIC',
    title: '[R7.1] Jimi Hendrix: The Sonic Alchemist & The Electric Church',
    summary: '[R7.1] Jimi Hendrix: The Sonic Alchemist & The Electric Church',
    annotationTitle: '[R7.1] Jimi Hendrix: The Sonic Alchemist & The Electric Church',
    roadmapItemId: 'R7.1',
    clusterId: null,
    issue: null,
    workspaceRoot: 'C:/Users/lukas/Projects/thetunemachine_agy',
    worktreePath: 'C:/Users/lukas/Projects/thetunemachine_agy',
    isLinkedWorktree: false,
    git: {
      branch: 'main',
      uncommittedFiles: 4,
      lastCommit: 'c7b25d8',
      aheadCount: 0,
      isMerged: false
    },
    isWorking: true,
    status: 'IN_PROGRESS',
    lastEvent: 'ToolExecution',
    progress: {
      percent: 86,
      source: 'DERIVED'
    },
    createdAt: '2026-11-09T10:42:38.000Z',
    updatedAt: new Date().toISOString()
  },
  {
    conversationId: 'e169c9b2-d2a3-4f48-b9db-131a9b946d9c',
    tier: 'ATOMIC',
    title: '[R8.1] 1959: The Watershed Year of Jazz',
    summary: '[R8.1] 1959: The Watershed Year of Jazz',
    annotationTitle: '[R8.1] 1959: The Watershed Year of Jazz',
    roadmapItemId: 'R8.1',
    clusterId: null,
    issue: null,
    workspaceRoot: 'C:/Users/lukas/Projects/thetunemachine_agy',
    worktreePath: 'C:/Users/lukas/Projects/thetunemachine_agy',
    isLinkedWorktree: false,
    git: {
      branch: 'main',
      uncommittedFiles: 4,
      lastCommit: 'c7b25d8',
      aheadCount: 0,
      isMerged: false
    },
    isWorking: false,
    status: 'IN_PROGRESS',
    lastEvent: 'Stop',
    progress: {
      percent: 95,
      source: 'DERIVED'
    },
    createdAt: '2026-11-09T11:45:09.000Z',
    updatedAt: new Date().toISOString()
  },
  {
    conversationId: '1dad1c55-e364-4cb3-8ca1-e7f061658961',
    tier: 'ATOMIC',
    title: '[R1.4] Van Morrison & The Caledonia Soul Orchestra',
    summary: '[R1.4] Van Morrison & The Caledonia Soul Orchestra',
    annotationTitle: '[R1.4] Van Morrison & The Caledonia Soul Orchestra',
    roadmapItemId: 'R1.4',
    clusterId: null,
    issue: null,
    workspaceRoot: 'C:/Users/lukas/Projects/thetunemachine_agy',
    worktreePath: 'C:/Users/lukas/Projects/thetunemachine_agy/.solony/worktrees/r1-4-van-morrison-the-caledonia-soul',
    isLinkedWorktree: true,
    git: {
      branch: 'feat/r1-4-van-morrison-the-caledonia-soul',
      uncommittedFiles: 0,
      lastCommit: 'c7b25d8',
      aheadCount: 0,
      isMerged: false
    },
    isWorking: false,
    status: 'IN_PROGRESS',
    lastEvent: 'Stop',
    progress: {
      percent: 5,
      source: 'DERIVED'
    },
    createdAt: '2026-11-10T13:03:58.000Z',
    updatedAt: new Date().toISOString()
  }
];

for (const s of sessions) {
  const filePath = path.join(targetDir, `${s.conversationId}.json`);
  writeJsonAtomic(filePath, {
    schemaVersion: '0.2.0',
    ...s
  });
  console.log('Restored:', s.conversationId, s.title);
}
