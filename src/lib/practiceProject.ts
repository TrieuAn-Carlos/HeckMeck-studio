import { Timestamp } from 'firebase/firestore';
import type { CanvasEdge, CanvasElement } from '../types/studio';
import type { TutorialSandboxState } from './tutorialSandboxStore';

// Add independent drawings. The guided exercise must still start with one class.
export function addPracticeProject(state: TutorialSandboxState) {
  const [guided] = state.canvases;
  const [dice] = state.elementsByCanvas[guided.id];
  const [, roller, turn] = state.archNodes;
  const [mine, peer] = state.workItems;
  const [rules] = state.gameDocs;
  const [meeting] = state.notebookPages;
  const [, minh, linh] = state.members;
  const classes = 'tut_classes', sequence = 'tut_sequence', states = 'tut_states';
  const date = (day: number) => Timestamp.fromDate(new Date(Date.UTC(2026, 10, day, 12)));
  const shape = (key: string, kind: CanvasElement['kind'], title: string, x: number, y: number,
    width = 156, height = 68, archEntityId = ''): CanvasElement => ({
    ...dice, id: 'tut_' + key, kind, title, x, y, width, height, archEntityId, umlFields: [], umlMethods: [],
  });
  const edge = (from: string, to: string, label: string, relationType: CanvasEdge['relationType'] = 'flow'): CanvasEdge => ({
    id: 'tut_' + from + '_' + to, sourceId: 'tut_' + from, targetId: 'tut_' + to,
    sourceAnchor: 'auto', targetAnchor: 'auto', relationType, routing: 'straight',
    label, sourceMultiplicity: '', targetMultiplicity: '', rev: 1,
    createdBy: state.uid, updatedBy: state.uid, createdAt: null, updatedAt: null,
  });

  state.canvases.push(
    { ...guided, id: classes, name: 'Turn classes', folder: 'Class Design', updatedAt: date(4) },
    { ...guided, id: sequence, name: 'Keep a face', folder: 'Sequence', updatedAt: date(3) },
    { ...guided, id: states, name: 'Turn states', folder: 'State Machines', updatedAt: date(2) },
  );
  state.elementsByCanvas[classes] = [
    shape('engine', 'uml-class', turn.name, 88, 124, 276, 174, turn.id),
    shape('roller', 'uml-class', roller.name, 508, 124, 276, 174, roller.id),
  ];
  state.edgesByCanvas[classes] = [edge('engine', 'roller', 'uses', 'dependency')];
  state.elementsByCanvas[sequence] = [
    shape('player', 'sequence-lifeline', 'Player', 80, 90, 144, 180),
    shape('controller', 'sequence-lifeline', ':TurnEngine', 390, 90, 144, 180),
    shape('dice', 'sequence-lifeline', ':DiceRoller', 700, 90, 144, 340),
  ];
  state.edgesByCanvas[sequence] = [
    edge('player', 'controller', '1. choose face', 'sequence-msg'),
    edge('controller', 'dice', '2. keepFace(face)', 'sequence-msg'),
  ];
  state.elementsByCanvas[states] = [
    shape('roll', 'state-node', 'Roll', 80, 112),
    shape('pick', 'state-node', 'Choose face', 360, 112),
    shape('decide', 'state-node', 'Decide', 640, 112),
    shape('bust', 'state-node', 'Bust', 80, 292),
    shape('claim', 'state-node', 'Claim tile', 640, 292),
    shape('end', 'state-node', 'End turn', 360, 292),
  ];
  state.edgesByCanvas[states] = [
    edge('roll', 'pick', 'new face'), edge('pick', 'decide', 'keep all'),
    { ...edge('decide', 'roll', 'roll again'), sourceAnchor: 'top', targetAnchor: 'top', routing: 'orthogonal' },
    edge('roll', 'bust', 'no new face'), edge('decide', 'claim', 'legal claim'),
    edge('decide', 'bust', 'no dice or claim left'), edge('claim', 'end', ''), edge('bust', 'end', ''),
  ];

  Object.assign(mine, { title: 'Define when a turn ends', description: 'Show how TurnEngine asks DiceRoller for the kept faces before deciding whether a claim is legal.', linkedCanvasIds: [classes] });
  Object.assign(peer, { title: 'Show claim and bust outcomes', description: 'Sketch the feedback the player sees after each outcome.', linkedCanvasIds: [states] });
  state.workItems.push(
    { ...mine, id: 'tut_work_linh', ownerUid: linh.uid, title: 'Trace a face selection', description: 'Show how a single choice keeps every matching die.', linkedArchIds: [roller.id], linkedCanvasIds: [sequence], status: 'review' },
    { ...mine, id: 'tut_work_done', ownerUid: minh.uid, title: 'Map the turn states', description: 'Separate rolling, choosing and claiming.', status: 'done', linkedArchIds: [], linkedCanvasIds: [states] },
  );
  Object.assign(rules, {
    title: 'A claim needs a worm', createdAt: date(1), embeddedCanvasIds: [states], linkedArchIds: [],
    content: 'Keep at least one worm before claiming a tile. A worm scores five, but a five does not count as a worm.\n\n## Turn rules\n- Roll eight dice. Set aside every die with one chosen face that you have not kept yet. Roll only the remaining dice.\n- With a worm, match a grill tile or steal an opponent’s exposed tile with the exact total. If the exact tile is unavailable, look for the closest lower tile on the grill.\n- A roll with no new face ends the turn unsuccessfully. Return your top tile if you have one.\n\n## Design question\nHow should the player see why a claim is unavailable?',
  });
  state.gameDocs.push({
    ...rules, id: 'tut_story', category: 'interactions', title: 'Keep all matching dice',
    content: 'As a player, I want one choice to reserve every die showing that face so I cannot accidentally keep only some of them.\n\n## Example\nIf three dice show 4, choosing 4 keeps all three. Four is unavailable for the rest of the turn.',
    decisionStatus: 'confirmed', createdAt: date(2), embeddedCanvasIds: [sequence], linkedArchIds: [roller.id],
  });
  Object.assign(meeting, { title: 'Meeting · Turn walkthrough', content: '## Agreed\nSeparate the total from worm eligibility. See [[TurnEngine]].\n\n## Still open\nHow should we explain a failed claim to the player?', createdAt: date(3) });
  state.notebookPages.push({
    ...meeting, id: 'tut_adr', kind: 'adr', title: 'Keep claim rules in TurnEngine',
    content: 'TurnEngine decides when a claim is legal so the interface cannot confuse five points with a worm. DiceRoller only tracks rolls and kept faces.\n\n## Alternative\nChecking the total inside the view would duplicate a rule every time we add another view.',
    embeddedCanvasIds: [classes], linkedArchIds: [turn.id], createdAt: date(4),
  });
  return state;
}
