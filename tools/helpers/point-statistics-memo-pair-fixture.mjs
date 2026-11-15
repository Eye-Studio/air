import { assertPointPairReliefPacket } from '../../engine/terrain/relief-source-capability.mjs';

/** Controlled v4 key-collision stream, not natural atmosphere-ray incidence. */
export function buildMemoPairRecords(field) {
  const info=assertPointPairReliefPacket(field);
  if(info.version!==4)throw Error('Two actual point descriptors required');
  const descriptors=[info.descriptorOffset,info.cameraDescriptorOffset],rows=[];
  for(const x of [2.3,64.3,128.3,255.3,400.3,509.3])for(const y of [32.4,128.4,256.4,480.4]) {
    for(const index of [0,0,1,1,0,0]) {
      const d=descriptors[index],f=field.subarray(d+4,d+36);
      if(x>=f[7]-2||y>=f[11]-2)throw Error('Fixture requires captured 513-square fields');
      const phi0=Math.atan2(f[20],f[21]),phi=phi0+(y-f[17])/f[19],theta=(x-f[16])/f[18],r=f[3];
      const east=r*Math.cos(phi)*Math.sin(theta);
      const north=r*(Math.sin(phi)*Math.cos(phi0)-Math.cos(phi)*Math.sin(phi0)*Math.cos(theta));
      const vertical=r*(Math.cos(phi)*Math.cos(phi0)*Math.cos(theta)+Math.sin(phi)*Math.sin(phi0)-1);
      const p=[0,1,2].map(i=>f[i]+f[4+i]*east+f[8+i]*north+f[12+i]*vertical);
      rows.push(...p,d,f[12],f[13],f[14],0);
    }
  }
  return new Float32Array(rows);
}
