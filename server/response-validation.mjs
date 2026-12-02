// A valid JSON string can still contain an unfinished sentence or Markdown block.
export function isCompleteInterviewReply(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  let fence;
  const prose = [];
  for (const line of text.split('\n')) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
    } else if (!fence) prose.push(line);
  }
  if (fence) return false;
  const content = prose.join('\n').replace(/(`+)[\s\S]*?\1(?!`)/g, '').replace(/\\[\s\S]/g, '');
  if (content.includes('`')) return false;
  if ((content.match(/\*\*/g)?.length ?? 0) % 2 || (content.match(/__/g)?.length ?? 0) % 2) return false;
  const ending = content.trim().replace(/[\s*_`"'”’」』）》)\]}]+$/u, '');
  return /[。！？.!?]$/u.test(ending) && /[？?]/u.test(content);
}
