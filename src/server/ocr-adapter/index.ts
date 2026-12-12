export { computePageCount, transformArticles } from "./article-transform";
export { transformAds } from "./ad-transform";
export { letterSalutation, rulePieceType } from "./piece-type";
export type { PieceType, RulePieceType } from "./piece-type";

import { computePageCount, transformArticles } from "./article-transform";
import { transformAds } from "./ad-transform";

const ocrAdapter = {
  transformArticles,
  transformAds,
  computePageCount,
};

export default ocrAdapter;
