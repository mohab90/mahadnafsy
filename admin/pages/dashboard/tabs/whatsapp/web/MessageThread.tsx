import { memo, type RefObject } from 'react';
import Ticks from './Ticks';
import { timeOf, type Message } from './waTypes';

/** The messages of the open chat, newest at the bottom; a message typed on the phone says so. Drawn again only when they change. */
export default memo(function MessageThread({ messages, bottom }: { messages: Message[]; bottom: RefObject<HTMLDivElement | null> }) {
  return (
    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-[#efeae2] px-4 py-3">
      {messages.map(message => (
        <div key={message.id} className={`flex ${message.fromMe ? 'justify-start' : 'justify-end'}`}>
          <div className={`max-w-[75%] whitespace-pre-wrap break-words rounded-xl px-3 py-1.5 text-sm shadow-sm ${message.fromMe ? 'bg-[#d9fdd3]' : 'bg-white'}`}>
            {message.body}
            <div className="mt-0.5 flex items-center justify-end gap-1 text-left text-[10px] text-gray-400">
              {timeOf(message.sentAt)}{message.fromMe && !message.sentBySystem ? ' · من الموبايل' : ''}
              {message.fromMe && <Ticks status={message.status} />}
            </div>
          </div>
        </div>
      ))}
      <div ref={bottom} />
    </div>
  );
});
