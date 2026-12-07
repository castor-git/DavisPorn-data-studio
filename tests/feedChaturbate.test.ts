import {Readable} from 'stream';
import {describe, expect, it} from 'vitest';
import {
  buildChaturbateFeedUrl,
  CHATURBATE_V1_ENDPOINT,
  CHATURBATE_V2_ENDPOINT,
  detectChaturbateVersionFromUrl,
  isChaturbateFeedUrl,
} from '../shared/chaturbateFeeds.ts';
import {iterChaturbateFeed} from '../server/chaturbateParser.ts';
import {detectFeedType} from '../server/feedImporter.ts';

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) {
    out.push(item);
  }
  return out;
}

describe('Chaturbate Affiliate API Feeds (v1 & v2)', () => {
  it('builds valid Chaturbate v1 (JSON/XML) and v2 (JSON + client_ip) URLs', () => {
    const v2Url = buildChaturbateFeedUrl({
      version: 'v2',
      wm: '9o999',
      client_ip: 'request_ip',
      limit: 50,
      gender: 'f,c',
      region: 'europe_russia',
      tag: 'blonde, lovense',
      hd: true,
      exhibitionist: true,
    });
    expect(v2Url.startsWith(CHATURBATE_V2_ENDPOINT)).toBe(true);
    const u2 = new URL(v2Url);
    expect(u2.searchParams.get('wm')).toBe('9o999');
    expect(u2.searchParams.get('client_ip')).toBe('request_ip');
    expect(u2.searchParams.get('format')).toBe('json');
    expect(u2.searchParams.get('limit')).toBe('50');
    expect(u2.searchParams.getAll('gender')).toEqual(['f', 'c']);
    expect(u2.searchParams.get('region')).toBe('europe_russia');
    expect(u2.searchParams.getAll('tag')).toEqual(['blonde', 'lovense']);
    expect(u2.searchParams.get('hd')).toBe('true');
    expect(u2.searchParams.get('exhibitionist')).toBe('true');

    const v1XmlUrl = buildChaturbateFeedUrl({
      version: 'v1',
      wm: '123ab',
      format: 'xml',
      limit: 25,
    });
    expect(v1XmlUrl.startsWith(CHATURBATE_V1_ENDPOINT)).toBe(true);
    const u1 = new URL(v1XmlUrl);
    expect(u1.searchParams.get('wm')).toBe('123ab');
    expect(u1.searchParams.get('format')).toBe('xml');
    expect(u1.searchParams.get('client_ip')).toBeNull();
    expect(u1.searchParams.get('limit')).toBe('25');
  });

  it('auto-detects Chaturbate v1 and v2 feed URLs', () => {
    const v1 = 'https://chaturbate.com/affiliates/api/onlinerooms/?format=json&wm=testwm';
    const v2 = 'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm=testwm&client_ip=request_ip';
    expect(isChaturbateFeedUrl(v1)).toBe(true);
    expect(isChaturbateFeedUrl(v2)).toBe(true);
    expect(detectChaturbateVersionFromUrl(v1)).toBe('v1');
    expect(detectChaturbateVersionFromUrl(v2)).toBe('v2');
    expect(detectFeedType(v1, 'auto')).toBe('chaturbate');
    expect(detectFeedType(v2, 'auto')).toBe('chaturbate');
  });

  it('parses Chaturbate v2 JSON object ({ count, results }) accurately', async () => {
    const payload = JSON.stringify({
      count: 1,
      results: [
        {
          username: 'sunny_cam',
          display_name: 'Sunny Cam',
          gender: 'f',
          age: 22,
          is_hd: true,
          is_new: false,
          current_show: 'public',
          room_subject: 'Chill music & dance #blonde #lovense',
          tags: ['blonde', 'lovense', 'hd'],
          image_url: 'https://roomimg.stream.highwebmedia.com/riw/sunny_cam.jpg',
          image_url_360x270: 'https://roomimg.stream.highwebmedia.com/ri/sunny_cam.jpg',
          chat_room_url_revshare: 'https://chaturbate.com/in/?tour=hr8m&campaign=9o999&track=default&room=sunny_cam',
          iframe_embed_revshare:
            "<iframe src='https://chaturbate.com/in/?tour=Limj&campaign=9o999&track=embed&room=sunny_cam' height=528 width=850 frameborder=0 class='code' scrolling='no'></iframe>",
          num_users: 1420,
          num_followers: 38900,
          seconds_online: 3725,
          country: 'PL',
          location: 'Warsaw',
          spoken_languages: 'Polish, English',
        },
      ],
    });

    const rows = await collect(iterChaturbateFeed(Readable.from([payload]), {idPrefixMode: 'domain'}));
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('chaturbate:sunny_cam');
    expect(rows[0].raw_id).toBe('sunny_cam');
    expect(rows[0].source_site).toBe('chaturbate.com');
    expect(rows[0].title).toBe('Chill music & dance #blonde #lovense');
    expect(rows[0].models).toBe('Sunny Cam');
    expect(rows[0].categories).toBe('Female');
    expect(rows[0].keywords).toBe('blonde, lovense, hd');
    expect(rows[0].views).toBe(1420);
    expect(rows[0].length_sec).toBe(3725);
    expect(rows[0].length_min).toBe('62:05');
    expect(rows[0].is_hd).toBe(1);
    expect(rows[0].quality).toBe('HD');
    expect(rows[0].studio).toBe('Chaturbate');
    expect(rows[0].thumb_url).toBe('https://roomimg.stream.highwebmedia.com/ri/sunny_cam.jpg');
    expect(rows[0].embed_url).toContain('room=sunny_cam');
  });

  it('parses Chaturbate v1 JSON array and XML responses with raw ID mode', async () => {
    const v1Json = JSON.stringify([
      {
        username: 'alex_and_mia',
        gender: 'c',
        is_hd: false,
        room_subject: 'Couple show tonight',
        tags: ['couple', 'latina'],
        num_users: 310,
        seconds_online: 95,
      },
    ]);
    const jsonRows = await collect(iterChaturbateFeed(Readable.from([v1Json]), {idPrefixMode: 'raw'}));
    expect(jsonRows).toHaveLength(1);
    expect(jsonRows[0].id).toBe('alex_and_mia');
    expect(jsonRows[0].categories).toBe('Couple');
    expect(jsonRows[0].is_hd).toBe(0);
    expect(jsonRows[0].quality).toBe('SD');
    expect(jsonRows[0].length_min).toBe('1:35');

    const v1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <response>
        <room>
          <username>trans_star</username>
          <display_name>Trans Star</display_name>
          <gender>s</gender>
          <is_hd>true</is_hd>
          <room_subject>Late night hangout</room_subject>
          <tags><tag>trans</tag><tag>chat</tag></tags>
          <num_users>88</num_users>
          <seconds_online>605</seconds_online>
          <image_url_360x270>https://roomimg.stream.highwebmedia.com/ri/trans_star.jpg</image_url_360x270>
        </room>
      </response>`;
    const xmlRows = await collect(iterChaturbateFeed(Readable.from([v1Xml]), {idPrefixMode: 'domain'}));
    expect(xmlRows).toHaveLength(1);
    expect(xmlRows[0].id).toBe('chaturbate:trans_star');
    expect(xmlRows[0].categories).toBe('Trans');
    expect(xmlRows[0].keywords).toBe('trans, chat');
    expect(xmlRows[0].views).toBe(88);
    expect(xmlRows[0].length_min).toBe('10:05');
  });

  it('throws clear error messages when Chaturbate API returns validation errors', async () => {
    const errPayload = JSON.stringify({
      errors: {
        wm: [{message: 'This field is required.', code: 'required'}],
      },
    });
    await expect(collect(iterChaturbateFeed(Readable.from([errPayload])))).rejects.toThrow(/wm: This field is required/i);
  });
});
