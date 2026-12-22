import type { AnalysisResult } from '../types';

/**
 * Analysis that came with a game file, so nothing says a network of this app
 * produced figures it only read. A search that replaces the result replaces
 * the object, which drops it from here by itself.
 */
const imported = new WeakSet<AnalysisResult>();

export const markImportedAnalysis = (analysis: AnalysisResult): AnalysisResult => {
  imported.add(analysis);
  return analysis;
};

export const isImportedAnalysis = (analysis: AnalysisResult | null | undefined): boolean =>
  !!analysis && imported.has(analysis);
