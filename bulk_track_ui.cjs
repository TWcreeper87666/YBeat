const fs = require('fs');
const path = require('path');
const simple = {
  'applyAll.ts': ['c', 'src', 'f', 'clip'],
  'beatGrid.ts': ['c', 'clip'],
  'EditorWindow.tsx': ['c'],
  'ParamGizmos.tsx': ['f', 'c'],
  'SubtitlesDialog.tsx': ['c', 'clip'],
  'takeScope.ts': ['c'],
  'aeboard/AeProps.tsx': ['fx'],
  'aeboard/rows.tsx': ['c'],
  'trSelect.ts': ['c'],
  'dnd.ts': ['clip', 'c', 'fxUnder'],
  'Timeline.tsx': ['it', 'item', 'x', 'g.it', 'other', 'c', 'a', 'f', 'parent'],
  'LeftPanel.tsx': ['clip', 'c', 'fx'],
  'Preview.tsx': ['c', 'a'],
  'AnimPanel.tsx': ['a'],
};
for (const [file, vars] of Object.entries(simple)) {
  const p = path.join('src/ui', file);
  let source = fs.readFileSync(p, 'utf8');
  for (const v of vars.sort((a, b) => b.length - a.length)) {
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    source = source.replace(new RegExp(`\\b${escaped}\\.track\\b`, 'g'), `${v}.trackId`);
  }
  fs.writeFileSync(p, source);
}
