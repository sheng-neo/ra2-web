/**
 * 行人模型（models 轮）的入口：首帧之后由 pedestrians.ts 动态导入（不进首屏包）。
 * 取清单与数据、建图层；失败时抛错，由调用方报一次 console.error 并继续用原来的人形。
 */
import { loadPeopleData } from './data';
import { PeopleLayers } from './layers';

export { modelLookOf, type ModelLook } from './assign';
export type { PeopleLayers } from './layers';

export interface PeopleModelOptions {
  base: string;
  warmth: number;
  /** 近景模型的上限（0 = 不要近景，LOW 档：连图集都不下载）。 */
  nearCap: number;
  midCap: number;
}

export async function createPeopleLayers(o: PeopleModelOptions): Promise<PeopleLayers> {
  const data = await loadPeopleData(o.base, o.nearCap > 0);
  return new PeopleLayers(data, o.warmth, o.nearCap, o.midCap);
}
