import type { StudioRoom } from '../../types/studio';
import type { TutorialChapter, TutorialStepId } from './tutorialSteps';

export const TUTORIAL_CHAPTER_START: Record<TutorialChapter, TutorialStepId> = {
  canvas: 'canvas-create', architecture: 'to-architecture', 'game-design': 'to-game-design', work: 'to-work', notebook: 'to-notebook', tips: 'palette',
};
export const TUTORIAL_CHAPTER_ROOMS: Record<TutorialChapter, StudioRoom> = {
  canvas: 'canvas', architecture: 'architecture', 'game-design': 'game-design', work: 'work', notebook: 'notebook', tips: 'notebook',
};
export const TUTORIAL_ROOM_NAMES: Record<StudioRoom, string> = {
  overview: 'Overview', canvas: 'Design Canvas', architecture: 'Java Architecture', 'game-design': 'Game Design', work: 'Work Division', notebook: 'Notebook',
};
