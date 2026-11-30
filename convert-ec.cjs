const fs = require('fs');
const ts = require('typescript');
const file = 'src/ui/EffectControls.tsx';
let source = fs.readFileSync(file, 'utf8');
const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const changes = [], counts = {};
function visit(node) {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    if (opening.tagName.getText(ast) === 'div') {
      const attr = opening.attributes.properties.find(a => ts.isJsxAttribute(a) && a.name.getText(ast) === 'className');
      const cls = attr?.initializer?.getText(ast) ?? '';
      const type = /\bec-row\b/.test(cls) ? 'TimelineFlowRow' : /\bec-left\b/.test(cls) ? 'TimelineFlowLabel' : /\bec-right\b/.test(cls) ? 'TimelineFlowCell' : null;
      if (type) {
        const tag = opening.tagName;
        changes.push([tag.getStart(ast), tag.getEnd(), type]);
        if (ts.isJsxElement(node)) changes.push([node.closingElement.tagName.getStart(ast), node.closingElement.tagName.getEnd(), type]);
        counts[type] = (counts[type] || 0) + 1;
      }
    }
  }
  ts.forEachChild(node, visit);
}
visit(ast);
for (const [a,b,v] of changes.sort((a,b) => b[0]-a[0])) source = source.slice(0,a)+v+source.slice(b);
fs.writeFileSync(file, source);
console.log(counts);
