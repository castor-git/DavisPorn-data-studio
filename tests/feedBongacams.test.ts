import {Readable} from 'stream';
import {describe, expect, it} from 'vitest';
import {iterBongacamsFeed, parseBongacamsDurationSec} from '../server/bongacamsParser.ts';
import {detectFeedType} from '../server/feedImporter.ts';
import {buildBongacamsFeedUrl, isBongacamsFeedUrl} from '../shared/bongacamsFeeds.ts';

describe('BongaCams / BongaCash affiliate feeds & API', () => {
  it('builds API (json/xml/yaml) and Video Export (csv/xml/rss) URLs accurately', () => {
    const apiJson = buildBongacamsFeedUrl({
      mode: 'api',
      campaignId: '347530',
      apiFormat: 'json',
      apiLimit: 10,
    });
    const apiJsonUrl = new URL(apiJson);
    expect(apiJsonUrl.origin + apiJsonUrl.pathname).toBe('https://bngprm.com/promo.php');
    expect(apiJsonUrl.searchParams.get('c')).toBe('347530');
    expect(apiJsonUrl.searchParams.get('type')).toBe('api');
    expect(apiJsonUrl.searchParams.get('api_v')).toBe('1');
    expect(apiJsonUrl.searchParams.get('limit')).toBe('10');
    expect(apiJsonUrl.searchParams.get('api_type')).toBe('json');

    const videoRss = buildBongacamsFeedUrl({
      mode: 'video_export',
      campaignId: '347530',
      videoFormat: 'rss',
      videoAmount: 1000,
      videoSize: 'original',
      videoCategory: 'all_female',
      oneLine: true,
    });
    const videoUrl = new URL(videoRss);
    expect(videoUrl.searchParams.get('c')).toBe('347530');
    expect(videoUrl.searchParams.get('type')).toBe('video_export');
    expect(videoUrl.searchParams.get('ve[format]')).toBe('rss');
    expect(videoUrl.searchParams.get('ve[amount]')).toBe('1000');
    expect(videoUrl.searchParams.get('ve[size]')).toBe('original');
    expect(videoUrl.searchParams.get('ve[one_line]')).toBe('1');
    expect(videoUrl.searchParams.get('ve[video_id]')).toBe('1');
    expect(videoUrl.searchParams.get('ve[title]')).toBe('1');
    expect(videoUrl.searchParams.get('ve[show_categories]')).toBe('1');
    expect(videoUrl.searchParams.get('ve[duration]')).toBe('1');
    expect(videoUrl.searchParams.get('ve[date]')).toBe('1');
    expect(videoUrl.searchParams.get('ve[categories][]')).toBe('all_female');
  });

  it('detects BongaCams URLs automatically in detectFeedType', () => {
    const sampleApi =
      'https://bngprm.com/promo.php?c=347530&type=api&api_v=1&limit=10&api_type=xml';
    const sampleVideo =
      'https://bngprm.com/promo.php?c=347530&type=video_export&ve%5Bformat%5D=csv';

    expect(isBongacamsFeedUrl(sampleApi)).toBe(true);
    expect(isBongacamsFeedUrl(sampleVideo)).toBe(true);
    expect(isBongacamsFeedUrl('https://www.eporner.com/api/v2/feeds/')).toBe(false);

    expect(detectFeedType(sampleApi, 'auto')).toBe('bongacams');
    expect(detectFeedType(sampleVideo, 'auto')).toBe('bongacams');
    expect(detectFeedType('custom.txt', 'bongacams')).toBe('bongacams');
  });

  it('parses BongaCams Online API JSON preserving all 45+ fields and normalizing URLs', async () => {
    const payload = JSON.stringify([
      {
        username: 'AnnySun',
        gender: 'Female',
        display_name: 'AnnySun',
        display_age: 23,
        height: '168 cm',
        weight: '54 kg',
        ethnicity: 'White',
        nymphomaniac: 'Yes',
        relationship_status: 'Single',
        sexual_preference: 'Bisexual',
        hair_color: 'Blonde',
        eye_color: 'Blue',
        bust_penis_size: 'Medium',
        pubic_hair: 'Shaved',
        hometown: 'Prague',
        homecountry: 'Czech Republic',
        primary_language: 'English',
        primary_language_key: 'en',
        secondary_language: 'Polish',
        secondary_language_key: 'pl',
        seven_days_live_time: 18.5,
        thirty_days_live_time: 72.25,
        turns_on: 'Music and flirting',
        turns_off: 'Rudeness',
        signup_date: '2024-01-10',
        last_update_date: '2026-05-20',
        profile_page_url: 'https://bngprm.com/promo.php?c=347530&track=profile',
        profile_images: {
          profile_image: '//i.bgicdn.com/profiles/annysun.jpg',
          thumbnail_image_big: '//i.bgicdn.com/thumbs/annysun_big.jpg',
          thumbnail_image_medium: '//i.bgicdn.com/thumbs/annysun_med.jpg',
          thumbnail_image_small: '//i.bgicdn.com/thumbs/annysun_sm.jpg',
          thumbnail_image_big_live: '//i.bgicdn.com/live/annysun_big.jpg',
          thumbnail_image_medium_live: '//i.bgicdn.com/live/annysun_med.jpg',
        },
        status: true,
        chat_status: 'free',
        online_time: 145,
        chat_url: 'https://bngprm.com/promo.php?c=347530&track=chat',
        embed_chat_url: 'https://bngprm.com/promo.php?c=347530&track=embed',
        random_chat_url: 'https://bngprm.com/promo.php?c=347530&track=random',
        popular_chat_url: 'https://bngprm.com/promo.php?c=347530&track=popular',
        chat_url_on_home_page: 'https://bngprm.com/promo.php?c=347530&track=home',
        direct_chat_url: 'https://bongacams.com/AnnySun',
        members_count: 342,
        vibratoy: true,
        hd_cam: true,
        is_geo: false,
        photos_count: 24,
        videos_count: 8,
        stream_feed_url: '//edge.bgicdn.com/hls/annysun.m3u8',
        chat_topic: 'Late night acoustic show #lovense',
        tags: {
          camshow: 'camshow',
          'dildo-play': 'dildo play',
        },
      },
    ]);

    const rows: Array<Record<string, unknown>> = [];
    for await (const rec of iterBongacamsFeed(Readable.from([payload]), {idPrefixMode: 'domain'})) {
      rows.push(rec);
    }

    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.id).toBe('bongacams:AnnySun');
    expect(r.raw_id).toBe('AnnySun');
    expect(r.username).toBe('AnnySun');
    expect(r.display_age).toBe(23);
    expect(r.homecountry).toBe('Czech Republic');
    expect(r.primary_language_key).toBe('en');
    expect(r.secondary_language_key).toBe('pl');
    expect(r.seven_days_live_time).toBe(18.5);
    expect(r.thirty_days_live_time).toBe(72.25);
    expect(r.thumb_url).toBe('https://i.bgicdn.com/live/annysun_big.jpg');
    expect(r.profile_image).toBe('https://i.bgicdn.com/profiles/annysun.jpg');
    expect(r.thumbnail_image_big).toBe('https://i.bgicdn.com/thumbs/annysun_big.jpg');
    expect(r.thumbnail_image_medium_live).toBe('https://i.bgicdn.com/live/annysun_med.jpg');
    expect(r.stream_feed_url).toBe('https://edge.bgicdn.com/hls/annysun.m3u8');
    expect(r.chat_topic).toBe('Late night acoustic show #lovense');
    expect(r.title).toBe('Late night acoustic show #lovense');
    expect(r.keywords).toBe('camshow, dildo play');
    expect(r.members_count).toBe(342);
    expect(r.vibratoy).toBe(1);
    expect(r.hd_cam).toBe(1);
    expect(r.is_geo).toBe(0);
    expect(r.photos_count).toBe(24);
    expect(r.videos_count).toBe(8);
    expect(r.embed).toContain('https://bngprm.com/promo.php?c=347530&track=embed');
  });

  it('parses BongaCams Online API XML (<online_models><model>) and YAML formats', async () => {
    const xmlPayload = `<?xml version="1.0" encoding="UTF-8"?>
<online_models>
  <model>
    <username>KiraFox</username>
    <gender>Female</gender>
    <display_name>KiraFox</display_name>
    <display_age>21</display_age>
    <hair_color>Red</hair_color>
    <homecountry>Spain</homecountry>
    <online_time>90</online_time>
    <members_count>120</members_count>
    <hd_cam>1</hd_cam>
    <vibratoy>0</vibratoy>
    <chat_topic>Dancing in Madrid</chat_topic>
    <chat_url>https://bngprm.com/promo.php?c=347530&amp;m=KiraFox</chat_url>
    <embed_chat_url>https://bngprm.com/promo.php?c=347530&amp;embed=KiraFox</embed_chat_url>
    <profile_images>
      <profile_image>//i.bgicdn.com/kira/profile.jpg</profile_image>
      <thumbnail_image_big_live>//i.bgicdn.com/kira/live.jpg</thumbnail_image_big_live>
    </profile_images>
    <tags>
      <redhead>redhead</redhead>
      <dance>dance</dance>
    </tags>
  </model>
</online_models>`;

    const xmlRows: Array<Record<string, unknown>> = [];
    for await (const rec of iterBongacamsFeed(Readable.from([xmlPayload]), {idPrefixMode: 'raw'})) {
      xmlRows.push(rec);
    }
    expect(xmlRows).toHaveLength(1);
    expect(xmlRows[0].id).toBe('KiraFox');
    expect(xmlRows[0].hair_color).toBe('Red');
    expect(xmlRows[0].thumb_url).toBe('https://i.bgicdn.com/kira/live.jpg');
    expect(xmlRows[0].keywords).toBe('redhead, dance');
    expect(xmlRows[0].is_hd).toBe(1);
    expect(xmlRows[0].vibratoy).toBe(0);

    const yamlPayload = `---
-  username: MilaVibe
   gender: Female
   display_name: MilaVibe
   display_age: 25
   homecountry: Poland
   hd_cam: true
   members_count: 88
   chat_topic: "Evening chat & chill"
   chat_url: https://bngprm.com/promo.php?c=347530&m=MilaVibe
   profile_images:
     profile_image: //i.bgicdn.com/mila/p.jpg
     thumbnail_image_big_live: //i.bgicdn.com/mila/live.jpg
   tags:
     blonde: blonde
     chill: chill
`;

    const yamlRows: Array<Record<string, unknown>> = [];
    for await (const rec of iterBongacamsFeed(Readable.from([yamlPayload]), {idPrefixMode: 'domain'})) {
      yamlRows.push(rec);
    }
    expect(yamlRows).toHaveLength(1);
    expect(yamlRows[0].id).toBe('bongacams:MilaVibe');
    expect(yamlRows[0].display_age).toBe(25);
    expect(yamlRows[0].homecountry).toBe('Poland');
    expect(yamlRows[0].title).toBe('Evening chat & chill');
    expect(yamlRows[0].thumb_url).toBe('https://i.bgicdn.com/mila/live.jpg');
    expect(yamlRows[0].keywords).toBe('blonde, chill');
  });

  it('parses Video Content Export CSV (including <pre> wrapper and concatenated rows), XML Stream Rotator, and RSS', async () => {
    expect(parseBongacamsDurationSec('1m00s')).toBe(60);
    expect(parseBongacamsDurationSec('1h02m05s')).toBe(3725);

    const csvPayload = `<pre style="word-wrap: break-word; white-space: pre-wrap;">3079995|https://cdn.bgicdn.com/1.jpg;https://cdn.bgicdn.com/2.jpg|https://bngprm.com/promo.php?c=347530&csurl=https%3A%2F%2Fbongacams.com%2Ftubechat%2FLunaStar%2Fv3079995|Midnight dance|Female, Blonde|1m15s|2026-05-203079996|https://cdn.bgicdn.com/3.jpg|https://bngprm.com/promo.php?c=347530&csurl=https%3A%2F%2Fbongacams.com%2Ftubechat%2FEvaRose%2Fv3079996|Solo show|Female|0m45s|2026-05-19</pre>`;

    const csvRows: Array<Record<string, unknown>> = [];
    for await (const rec of iterBongacamsFeed(Readable.from([csvPayload]), {idPrefixMode: 'domain'})) {
      csvRows.push(rec);
    }
    expect(csvRows).toHaveLength(2);
    expect(csvRows[0].id).toBe('bongacams:3079995');
    expect(csvRows[0].models).toBe('LunaStar');
    expect(csvRows[0].title).toBe('Midnight dance');
    expect(csvRows[0].length_sec).toBe(75);
    expect(csvRows[0].added).toBe('2026-05-20');
    expect(csvRows[0].thumbs_list).toEqual(['https://cdn.bgicdn.com/1.jpg', 'https://cdn.bgicdn.com/2.jpg']);
    expect(csvRows[1].id).toBe('bongacams:3079996');
    expect(csvRows[1].models).toBe('EvaRose');
    expect(csvRows[1].length_sec).toBe(45);

    const videoXmlPayload = `<?xml version="1.0" encoding="UTF-8"?>
<items>
  <item>
    <title>Rotator Clip</title>
    <description><![CDATA[<a href="https%3A%2F%2Fbngprm.com%2Fpromo.php%3Fc%3D347530%26csurl%3Dhttps%253A%252F%252Fbongacams.com%252Ftubechat%252FNinaSky%252Fv8811"><img src="https://cdn.bgicdn.com/nina1.jpg" /></a><br/>ID: 8811<br/>Channels: Female, Brunette<br/>Duration: 2m10s<br/>Added: 2026-05-18]]></description>
  </item>
</items>`;

    const videoXmlRows: Array<Record<string, unknown>> = [];
    for await (const rec of iterBongacamsFeed(Readable.from([videoXmlPayload]), {idPrefixMode: 'domain'})) {
      videoXmlRows.push(rec);
    }
    expect(videoXmlRows).toHaveLength(1);
    expect(videoXmlRows[0].id).toBe('bongacams:8811');
    expect(videoXmlRows[0].url).toBe(
      'https://bngprm.com/promo.php?c=347530&csurl=https%3A%2F%2Fbongacams.com%2Ftubechat%2FNinaSky%2Fv8811',
    );
    expect(videoXmlRows[0].models).toBe('NinaSky');
    expect(videoXmlRows[0].categories).toBe('Female, Brunette');
    expect(videoXmlRows[0].length_sec).toBe(130);
    expect(videoXmlRows[0].added).toBe('2026-05-18');

    const rssPayload = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>RSS Grouped Video</title>
      <link>https://bngprm.com/promo.php?c=347530&amp;csurl=https%3A%2F%2Fbongacams.com%2Ftubechat%2FZoeyK%2Fv9901</link>
      <description><![CDATA[<img src="https://cdn.bgicdn.com/z1.jpg" /> ID: 9901 Channels: Female Duration: 3m00s Added: 2026-05-17]]></description>
    </item>
    <item>
      <title>RSS Grouped Video</title>
      <link>https://bngprm.com/promo.php?c=347530&amp;csurl=https%3A%2F%2Fbongacams.com%2Ftubechat%2FZoeyK%2Fv9901</link>
      <description><![CDATA[<img src="https://cdn.bgicdn.com/z2.jpg" /> ID: 9901 Channels: Female Duration: 3m00s Added: 2026-05-17]]></description>
    </item>
  </channel>
</rss>`;

    const rssRows: Array<Record<string, unknown>> = [];
    for await (const rec of iterBongacamsFeed(Readable.from([rssPayload]), {idPrefixMode: 'domain'})) {
      rssRows.push(rec);
    }
    expect(rssRows).toHaveLength(1);
    expect(rssRows[0].id).toBe('bongacams:9901');
    expect(rssRows[0].models).toBe('ZoeyK');
    expect(rssRows[0].thumbs_list).toEqual(['https://cdn.bgicdn.com/z1.jpg', 'https://cdn.bgicdn.com/z2.jpg']);
    expect(rssRows[0].length_sec).toBe(180);
  });

  it('builds API v2 URLs with categories[]/tags[] bracket params and limit=0, and parses API v2 JSON payload', async () => {
    const v2UrlStr = buildBongacamsFeedUrl({
      mode: 'api_v2',
      campaignId: '347530',
      clientIp: '162.120.187.35',
      section: 'couples',
      region: 'cis',
      sort: 'rank',
      categories: 'blonde, big-tits',
      tags: 'lovense, camshow',
      apiLimit: 0,
      offset: 20,
      username: 'markAndhella',
    });
    const v2Url = new URL(v2UrlStr);
    expect(v2Url.origin + v2Url.pathname).toBe('https://bngprm.com/api/v2/models-online');
    expect(v2Url.searchParams.get('c')).toBe('347530');
    expect(v2Url.searchParams.get('client_ip')).toBe('162.120.187.35');
    expect(v2Url.searchParams.get('section')).toBe('couples');
    expect(v2Url.searchParams.get('region')).toBe('cis');
    expect(v2Url.searchParams.get('sort')).toBe('rank');
    expect(v2Url.searchParams.get('limit')).toBe('0');
    expect(v2Url.searchParams.get('offset')).toBe('20');
    expect(v2Url.searchParams.get('username')).toBe('markAndhella');
    expect(v2Url.searchParams.getAll('categories[]')).toEqual(['blonde', 'big-tits']);
    expect(v2Url.searchParams.getAll('tags[]')).toEqual(['lovense', 'camshow']);

    expect(isBongacamsFeedUrl(v2UrlStr)).toBe(true);
    expect(detectFeedType(v2UrlStr, 'auto')).toBe('bongacams');

    const v2Payload = JSON.stringify({
      models: [
        {
          username: 'DahliaNoor',
          profile_page_url: 'https://bongacams.com/track?c=347530&csurl=https://bongacams.com/profile/DahliaNoor',
          display_name: 'lexira1n',
          display_age: 23,
          profile_images: {
            profile_image: 'https://i.bgicdn.com/0f1/profile.jpg',
            thumbnail_image_small: 'https://i.bgicdn.com/0f1/thumb.jpg',
            thumbnail_image_medium: 'https://i.bgicdn.com/0f1/thumb_medium.jpg',
            thumbnail_image_big: 'https://i.bgicdn.com/0f1/thumb_big.jpg',
          },
          live_images: {
            thumbnail_image_medium: 'https://i.bgicdn.com/live/0f1/xbig_lq/58d27b.jpg',
            thumbnail_image_big: 'https://i.bgicdn.com/live/0f1/xbig/58d27b.jpg',
          },
          chat_url: 'https://bongacams.com/track?c=347530&csurl=https://bongacams.com/chat-popup/DahliaNoor',
          chat_url_on_home_page: 'https://bongacams.com/track?c=347530&csurl=https://bongacams.com/DahliaNoor',
          direct_chat_url: 'https://bongacams.com/chat-popup/DahliaNoor',
          stream_feed_url: 'https://ded6812-edge16.bcvcdn.com/hls/stream_DahliaNoor/playlist.m3u8',
          online_time: 149,
          members_count: 1975,
          is_vibratoy: true,
          is_hd: true,
          social_networks: ['', 'instagram'],
          gender: 'female',
          region: 'europe',
          last_online_date: '2026-12-04 10:22',
          height: 'h5-3',
          heightValue: 160,
          heightUnit: 'cm',
          weight: 'w100',
          weightValue: 46,
          weightUnit: 'kg',
          bust_size: 'small',
          butt_size: 'medium',
          tags: {'0': 'camshow', '1': 'squirt'},
        },
      ],
      online_models: 1119,
      random_chat_url: 'https://bongacams.com/track?c=347530&csurl=https://bongacams.com/chat?livetab=female',
      popular_chat_url: 'https://bongacams.com/track?c=347530&csurl=https://bongacams.com/popular-chat?livetab=female',
    });

    const v2Rows: Array<Record<string, unknown>> = [];
    for await (const rec of iterBongacamsFeed(Readable.from([v2Payload]), {idPrefixMode: 'domain'})) {
      v2Rows.push(rec);
    }
    expect(v2Rows).toHaveLength(1);
    const r = v2Rows[0];
    expect(r.id).toBe('bongacams:DahliaNoor');
    expect(r.display_name).toBe('lexira1n');
    expect(r.thumb_url).toBe('https://i.bgicdn.com/live/0f1/xbig/58d27b.jpg');
    expect(r.thumbnail_image_big_live).toBe('https://i.bgicdn.com/live/0f1/xbig/58d27b.jpg');
    expect(r.thumbnail_image_medium_live).toBe('https://i.bgicdn.com/live/0f1/xbig_lq/58d27b.jpg');
    expect(r.is_hd).toBe(1);
    expect(r.is_vibratoy).toBe(1);
    expect(r.vibratoy).toBe(1);
    expect(r.region).toBe('europe');
    expect(r.added).toBe('2026-12-04 10:22');
    expect(r.last_online_date).toBe('2026-12-04 10:22');
    expect(r.height_value).toBe(160);
    expect(r.height_unit).toBe('cm');
    expect(r.weight_value).toBe(46);
    expect(r.weight_unit).toBe('kg');
    expect(r.bust_size).toBe('small');
    expect(r.butt_size).toBe('medium');
    expect(r.bust_penis_size).toBe('small');
    expect(r.social_networks).toBe('instagram');
    expect(r.online_models).toBe(1119);
    expect(r.random_chat_url).toContain('livetab=female');

    const errorPayload = JSON.stringify({message: "Please specify correct 'client_ip' parameter"});
    await expect(async () => {
      for await (const _ of iterBongacamsFeed(Readable.from([errorPayload]))) {
        // should throw
      }
    }).rejects.toThrow(/client_ip/i);
  });
});
