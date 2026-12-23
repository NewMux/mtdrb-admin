import { useEffect } from "react";

/** The tab's title and what search engines are told, for as long as the page is open. */
export function usePageMeta(title: string, options: { description?: string; index?: boolean } = {}): void {
  const { description, index = true } = options;
  useEffect(() => {
    const before = document.title;
    if (title) document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
  useEffect(() => {
    const undo = [
      setMeta("description", description),
      setMeta("robots", index ? undefined : "noindex, nofollow"),
    ];
    return () => undo.forEach((u) => u());
  }, [description, index]);
}

function setMeta(name: string, content: string | undefined): () => void {
  const tag = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!tag || !content) return () => undefined;
  const before = tag.content;
  tag.content = content;
  return () => {
    tag.content = before;
  };
}
