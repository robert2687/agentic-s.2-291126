import React, { useMemo, useState } from 'react';
import { BookOpen, Search } from 'lucide-react';
import type { KnowledgeArticle } from '../../shared/types';
import { KNOWLEDGE_ARTICLES } from '../data/knowledgeBase';
import { cn } from '../lib/utils';
import { Card, Input, Modal } from './ui/primitives';

const CATEGORIES: Array<'All' | KnowledgeArticle['category']> = [
  'All',
  'Architecture',
  'State',
  'DevOps',
  'AI Models',
  'Design',
  'Security',
];

function renderMarkdownBlocks(markdown: string) {
  const lines = markdown.split('\n');
  const elements: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  lines.forEach((line, idx) => {
    if (line.startsWith('```')) {
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        inCode = false;
        elements.push(
          <pre
            key={`code-${idx}`}
            className="rounded-md bg-slate-950 border border-slate-800 p-3 text-xs font-mono text-slate-200 overflow-x-auto my-3"
          >
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
      }
      return;
    }

    if (inCode) {
      codeLines.push(line);
      return;
    }

    if (line.startsWith('# ')) {
      elements.push(
        <h2 key={idx} className="text-lg font-semibold text-slate-900 dark:text-white mt-2 mb-2">
          {line.slice(2)}
        </h2>
      );
    } else if (line.startsWith('## ')) {
      elements.push(
        <h3 key={idx} className="text-sm font-semibold text-slate-900 dark:text-white mt-4 mb-1.5">
          {line.slice(3)}
        </h3>
      );
    } else if (line.startsWith('- ') || /^\d+\.\s/.test(line)) {
      elements.push(
        <p key={idx} className="text-sm text-slate-600 dark:text-slate-300 pl-3 py-0.5">
          {line}
        </p>
      );
    } else if (line.trim()) {
      elements.push(
        <p key={idx} className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed my-2">
          {line}
        </p>
      );
    }
  });

  return elements;
}

export function KnowledgeBaseView() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'All' | KnowledgeArticle['category']>('All');
  const [selectedArticle, setSelectedArticle] = useState<KnowledgeArticle | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return KNOWLEDGE_ARTICLES.filter((art) => {
      const catMatch = category === 'All' || art.category === category;
      const qMatch =
        !q ||
        art.title.toLowerCase().includes(q) ||
        art.summary.toLowerCase().includes(q) ||
        art.category.toLowerCase().includes(q);
      return catMatch && qMatch;
    });
  }, [search, category]);

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-6">
      <header className="border-b border-slate-200 dark:border-slate-800 pb-5 space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Knowledge Base
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Engineering architecture notes, security boundaries, and agent runtime specifications.
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search guides..."
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={cn(
                'px-2.5 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer',
                category === cat
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              )}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((article) => (
          <Card
            key={article.id}
            className="p-5 flex flex-col justify-between gap-4 hover:border-blue-500/40 transition-colors cursor-pointer"
            onClick={() => setSelectedArticle(article)}
          >
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium text-blue-600 dark:text-blue-400">
                  {article.category}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{article.readTime}</span>
              </div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white leading-snug">
                {article.title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {article.summary}
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 pt-2 border-t border-slate-200 dark:border-slate-800">
              <BookOpen className="w-3.5 h-3.5" />
              Read specification
            </div>
          </Card>
        ))}
      </div>

      <Modal
        open={Boolean(selectedArticle)}
        onClose={() => setSelectedArticle(null)}
        title={selectedArticle?.title ?? ''}
        description={
          selectedArticle ? `${selectedArticle.category} · ${selectedArticle.readTime}` : undefined
        }
      >
        {selectedArticle && <div>{renderMarkdownBlocks(selectedArticle.markdown)}</div>}
      </Modal>
    </div>
  );
}
