export function withRasterBitmap(bitmap, work) {
  try { return work(bitmap); } finally { bitmap.close(); }
}

export async function retireRasterPair({ owner, cpu, gpu, device, resources, encoder, activeSkin }) {
  const failures = [];
  const attempt = async work => { try { await work(); } catch (error) { failures.push(error); } };
  if (encoder && activeSkin) await attempt(() => owner.abort(encoder));
  await attempt(() => device.queue.onSubmittedWorkDone());
  await attempt(() => cpu?.dispose());
  await attempt(() => gpu?.dispose());
  await attempt(() => owner?.dispose());
  for (const resource of resources) await attempt(() => resource.destroy());
  await attempt(() => device.destroy());
  if (failures.length) throw new AggregateError(failures, 'Raster pair retirement failed');
}
