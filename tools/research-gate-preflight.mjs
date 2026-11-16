import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const ledgerUrl=new URL('../docs/history/renderer-decisions-before-adaptive-2026-11-01.md',import.meta.url);

// Discovery only: retained decisions are not current runtime acceptance.
export function findResearchGates(markdown,query){
  if(typeof markdown!=='string'||markdown.length>2_000_000)throw TypeError('Bounded decision ledger required');
  if(typeof query!=='string'||query.length>160)throw TypeError('Bounded research query required');
  const terms=[...new Set(query.toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter(Boolean))];
  if(!terms.length||terms.length>8||terms.some(t=>t.length<3))throw TypeError('Use one to eight specific terms of at least three characters');
  const hits=[];
  for(const [index,line]of markdown.split(/\r?\n/).entries()){
    if(!line.startsWith('|')||!line.trimEnd().endsWith('|'))continue;
    const columns=line.split('|').slice(1,-1).map(s=>s.trim());
    if(columns.length!==4||columns.some(s=>!s)||/^[-: ]+$/.test(columns[0]))continue;
    if(!terms.every(term=>line.toLowerCase().includes(term)))continue;
    hits.push(Object.freeze({line:index+1,candidate:columns[0],evidence:columns[1],decision:columns[2],references:columns[3]}));
  }
  return Object.freeze({terms:Object.freeze(terms),total:hits.length,hits:Object.freeze(hits.slice(0,12)),
    truncated:hits.length>12,scope:'Historical discovery only; inspect referenced source/evidence before new work'});
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const bytes=readFileSync(ledgerUrl);
  if(bytes.length>2_000_000)throw Error('Decision ledger exceeds budget');
  console.log(JSON.stringify(findResearchGates(bytes.toString('utf8'),process.argv.slice(2).join(' ')),null,2));
}
