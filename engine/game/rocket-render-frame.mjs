function vector(value, name) {
  if (!value || !['x','y','z'].every(k => Number.isFinite(value[k]))) throw new RangeError(`Invalid ${name}`);
  return [value.x,value.y,value.z];
}
function dot(a,b) { return a.reduce((s,v,i)=>s+v*b[i],0); }

/** Source model is Y-up in metres. Rebase in f64 BEFORE producing GPU f32. */
export function rocketModelFromFlight(snapshot, orientation, renderOrigin, modelOrigin) {
  if (!(snapshot instanceof Float64Array) || snapshot.length !== 20 || snapshot[0] !== 1
    || ![...snapshot].every((v,i)=>Number.isFinite(v)||(i===17&&v===Infinity))) {
    throw new RangeError('Rocket snapshot ABI1 required');
  }
  const position = [...snapshot.slice(1,4)], direction = [...snapshot.slice(7,10)];
  const right = vector(orientation?.right,'right'), forward = vector(orientation?.forward,'forward');
  const up = vector(orientation?.up,'up');
  const origin = vector(renderOrigin,'renderOrigin'), pivot = vector(modelOrigin,'modelOrigin');
  for (const axis of [right,forward,up]) if (Math.abs(dot(axis,axis)-1)>1e-8) throw new RangeError('Nonunit orientation');
  if ([dot(right,forward),dot(right,up),dot(forward,up)].some(v=>Math.abs(v)>1e-8)) throw new RangeError('Nonorthogonal orientation');
  const cross = [forward[1]*right[2]-forward[2]*right[1],forward[2]*right[0]-forward[0]*right[2],forward[0]*right[1]-forward[1]*right[0]];
  if (dot(cross,up)<1-1e-8 || direction.some((v,i)=>Math.abs(v-forward[i])>1e-8)) {
    throw new RangeError('Physics and render orientations disagree');
  }
  // For Y-up meshes, basis columns are right,thrust,-bodyUp (determinant +1).
  const columns = [right,forward,up.map(v=>-v)];
  const result = new Float32Array(16);
  columns.forEach((axis,c)=>result.set(axis,c*4));
  for(let i=0;i<3;i++)result[12+i]=position[i]-origin[i]-columns.reduce((s,axis,c)=>s+axis[i]*pivot[c],0);
  result[15]=1;
  if(!result.every(Number.isFinite))throw new RangeError('Rocket outside f32 render envelope');
  return result;
}
