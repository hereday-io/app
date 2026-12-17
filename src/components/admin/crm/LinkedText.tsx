import { splitLinks } from '@/lib/crm/links';

/** Free text (notes, timeline entries) with its http(s) URLs clickable. Keep whitespace with the caller's classes. */
const LinkedText = ({ text }: { text: string }) => (
  <>
    {splitLinks(text).map((part, i) =>
      'href' in part ? (
        <a
          key={i}
          href={part.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline-offset-2 hover:underline break-all"
        >
          {part.text}
        </a>
      ) : (
        <span key={i}>{part.text}</span>
      ),
    )}
  </>
);

export default LinkedText;
