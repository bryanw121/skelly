// The Instagram post in the event sheet (#300): only real post and reel links become an embed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { igEmbedUrl } from '../web/events-ui.js';

test('igEmbedUrl: posts and reels; nothing else', () => {
  assert.equal(igEmbedUrl('https://www.instagram.com/p/DezoR3UG6E8/'), 'https://www.instagram.com/p/DezoR3UG6E8/embed/captioned/');
  assert.equal(igEmbedUrl('https://instagram.com/reel/DfsFAw4sE-5'), 'https://www.instagram.com/reel/DfsFAw4sE-5/embed/captioned/');
  assert.equal(igEmbedUrl('https://www.instagram.com/tv/DfsFAw4sE-5/'), 'https://www.instagram.com/p/DfsFAw4sE-5/embed/captioned/');
  assert.equal(igEmbedUrl('https://www.instagram.com/someacct/p/DfsFAw4sE-5/'), 'https://www.instagram.com/p/DfsFAw4sE-5/embed/captioned/');
  assert.equal(igEmbedUrl('https://www.instagram.com/omotenashi_atx/'), null, 'a profile');
  assert.equal(igEmbedUrl('http://www.instagram.com/p/DezoR3UG6E8/'), null, 'not https');
  assert.equal(igEmbedUrl('https://evil-instagram.com/p/DezoR3UG6E8/'), null);
  assert.equal(igEmbedUrl('https://www.instagram.com.evil.test/p/DezoR3UG6E8/'), null);
  assert.equal(igEmbedUrl('https://www.instagram.com/p/x"onload=/'), null);
  assert.equal(igEmbedUrl('not a url'), null);
  assert.equal(igEmbedUrl(undefined), null);
});
