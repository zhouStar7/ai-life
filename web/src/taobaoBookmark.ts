type ImportRow = {
  title: string;
  variant?: string;
  image?: string;
  price?: number;
  displayPrice?: number;
};

// This function is serialized into the bookmarklet. Keep its runtime dependencies inside it.
function importVisibleTaobaoProducts(destination: string): void {
  if (location.protocol !== 'https:' && location.protocol !== 'http:') {
    alert('请在淘宝或天猫的商品或订单页面使用此书签。');
    return;
  }

  const productHosts = ['item.taobao.com', 'detail.tmall.com', 'detail.tmall.hk', 'chaoshi.detail.tmall.com', 'item.tmall.com', 'detail.ju.taobao.com'];
  // Mobile hosts also serve other surfaces. Recognize their exact product routes.
  const mobileProductPaths = new Map([
    ['h5.m.taobao.com', '/awp/core/detail.htm'],
    ['detail.m.tmall.com', '/item.htm'],
    ['m.intl.taobao.com', '/detail/detail.html'],
  ]);
  const orderHosts = ['buyertrade.taobao.com', 'trade.taobao.com', 'buyertrade.tmall.com', 'trade.tmall.com', 'trade.tmall.hk', 'buy.tmall.com', 'buy.taobao.com'];
  const snapshotPaths = ['/trade/detail/tradeSnap.htm', '/detail/orderSnap.htm', '/trade/snapshot'];
  const imageHosts = ['img.alicdn.com', 'gw.alicdn.com', 'g.alicdn.com', 'gd1.alicdn.com', 'gd2.alicdn.com', 'gd3.alicdn.com', 'gd4.alicdn.com', 'img01.taobaocdn.com', 'img02.taobaocdn.com', 'img03.taobaocdn.com', 'img04.taobaocdn.com'];
  const isOrder = orderHosts.includes(location.hostname);
  const isProduct = productHosts.includes(location.hostname) || mobileProductPaths.get(location.hostname) === location.pathname;
  if (!isOrder && !isProduct) {
    alert('请在淘宝或天猫的商品或订单页面使用此书签。');
    return;
  }

  function visible(element: Element): boolean {
    const view = element.ownerDocument.defaultView;
    if (!view) return false;
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
    if (style.display === 'contents') {
      for (let ancestor: Element | null = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const ancestorStyle = view.getComputedStyle(ancestor);
        if (ancestorStyle.display === 'none' || ancestorStyle.opacity === '0' || ancestorStyle.contentVisibility === 'hidden') return false;
      }
      return Array.from(element.children).some(visible);
    }
    if (!element.getClientRects().length) return false;
    if (typeof element.checkVisibility === 'function') {
      return element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    }
    for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
      const ancestorStyle = view.getComputedStyle(ancestor);
      if (ancestorStyle.display === 'none' || ancestorStyle.opacity === '0' || ancestorStyle.contentVisibility === 'hidden') return false;
    }
    return style.visibility === 'visible';
  }

  function normalize(value: string | null | undefined, limit: number): string {
    return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  }

  function text(element: Element): string {
    if (!visible(element)) return '';
    let hasHiddenChild = false;
    for (const child of element.querySelectorAll('*')) {
      if (child.getClientRects().length && !visible(child)) {
        hasHiddenChild = true;
        break;
      }
    }
    if (!hasHiddenChild && 'innerText' in element) return (element as HTMLElement).innerText;
    // Walk visible text nodes so one hidden hover icon does not erase a visible product title,
    // while still excluding opacity:0 / visibility:hidden injected text.
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || !visible(parent)) continue;
      const value = node.nodeValue ?? '';
      if (value) parts.push(value);
    }
    return parts.join('');
  }

  function firstText(root: ParentNode, selectors: string[], limit: number): string {
    for (const selector of selectors) {
      for (const element of root.querySelectorAll(selector)) {
        if (!visible(element)) continue;
        const value = normalize(text(element), limit);
        if (value) return value;
      }
    }
    return '';
  }

  function imageUrl(value: string | undefined, baseHref: string): string | undefined {
    if (!value || value.length > 1000) return;
    try {
      const url = new URL(value.startsWith('//') ? `${location.protocol}${value}` : value, baseHref);
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return;
      url.hash = '';
      url.search = '';
      if (/(?:^|\/)(?:s|grey|blank|spacer|transparent|pixel|1x1)\.gif$/i.test(url.pathname)) return;
      if (url.href.length <= 1000) return url.href;
    } catch {
      // A malformed image URL can be left out of an otherwise useful product row.
    }
  }

  function readImageUrl(image: HTMLImageElement): string | undefined {
    const baseHref = image.ownerDocument.URL || location.href;
    const srcsetFirst = image.getAttribute('srcset')?.split(',')[0]?.trim().split(/\s+/)[0];
    const candidates = [
      image.currentSrc,
      image.getAttribute('src') ?? undefined,
      srcsetFirst,
      image.getAttribute('data-src') ?? undefined,
      image.getAttribute('data-ks-lazyload') ?? undefined,
      image.getAttribute('data-lazy-src') ?? undefined,
    ];
    for (const candidate of candidates) {
      const value = imageUrl(candidate, baseHref);
      if (value) return value;
    }
  }

  function backgroundImageUrl(element: Element): string | undefined {
    const view = element.ownerDocument.defaultView;
    if (!view || !visible(element)) return;
    const bg = view.getComputedStyle(element).backgroundImage;
    const match = /url\(["']?([^"')]+)["']?\)/.exec(bg);
    if (!match) return;
    return imageUrl(match[1], element.ownerDocument.URL || location.href);
  }

  function firstImage(root: ParentNode, selectors: string[]): string | undefined {
    for (const selector of selectors) {
      for (const image of root.querySelectorAll<HTMLImageElement>(selector)) {
        if (!visible(image)) continue;
        const value = readImageUrl(image);
        if (value) return value;
      }
    }
  }

  function isAliImageHost(src: string): boolean {
    try {
      const host = new URL(src).hostname;
      return imageHosts.includes(host) || host.endsWith('.alicdn.com') || host.endsWith('.taobaocdn.com');
    } catch {
      return false;
    }
  }

  function isThumbBox(element: Element, minSize = 36): boolean {
    const rect = element.getBoundingClientRect();
    if (rect.width < minSize || rect.height < minSize || rect.width > 240 || rect.height > 240) return false;
    const ratio = rect.width / rect.height;
    if (ratio < 0.6 || ratio > 1.7) return false;
    const view = element.ownerDocument.defaultView;
    const radius = view ? view.getComputedStyle(element).borderRadius : '';
    if (minSize >= 44 && /^50%/.test(radius.trim())) return false;
    return true;
  }

  function isProductThumb(image: HTMLImageElement, minSize = 36): boolean {
    if (!visible(image)) return false;
    const src = readImageUrl(image);
    if (!src || !isAliImageHost(src)) return false;
    return isThumbBox(image, minSize);
  }

  function money(value: string): number | undefined {
    if (value.length > 64) return;
    const match = /^(?:[¥￥]\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\s*\.\s*(\d{1,2}))?\s*(?:元)?$/.exec(value.trim());
    if (!match) return;
    const whole = match[1].replace(/,/g, '');
    const fraction = (match[2] ?? '').padEnd(2, '0');
    const cents = Number(whole + fraction);
    if (!Number.isSafeInteger(cents)) return;
    const amount = cents / 100;
    const [wireWhole, wireFraction = ''] = String(amount).split('.');
    if (Number(wireWhole + wireFraction.padEnd(2, '0')) === cents) return amount;
  }

  function isStruck(element: Element): boolean {
    if (element.closest('del, s, strike')) return true;
    const view = element.ownerDocument.defaultView;
    if (!view) return false;
    for (let cur: Element | null = element, depth = 0; cur && depth < 5; cur = cur.parentElement, depth++) {
      if (view.getComputedStyle(cur).textDecorationLine.includes('line-through')) return true;
    }
    return false;
  }

  function priceText(element: Element): string {
    if (isStruck(element)) return '';
    return text(element).replace(/\s+/g, ' ').trim();
  }

  function listingPrice(root: ParentNode, selectors: string[], ignoreRowspan = false, allowCurrencyFallback = false): number | undefined {
    const paidSelector = '[data-paid-unit-price], .paid-unit-price, [class*="paidUnitPrice"], [class*="paid-unit-price"]';
    for (const selector of selectors) {
      const displayed = Array.from(root.querySelectorAll(selector))
        .filter(element => visible(element)
          && !element.matches(paidSelector)
          && (!ignoreRowspan || !element.closest('td[rowspan]:not([rowspan="1"])')))
        .map(element => ({ element, value: priceText(element) }))
        .filter(({ value }) => value);
      if (!displayed.length) continue;
      const label = /^(?:商品价格|当前价|优惠价|活动价|促销价|淘宝价|天猫价|券后价|到手价|商品单价|单价|标价|价格)\s*[：:]?\s*/;
      const prices = displayed.map(({ element, value }) => {
        // Some layouts render the range separator or “起” beside the price element.
        for (const sibling of [element.previousSibling, element.nextSibling]) {
          const adjacent = sibling instanceof Element ? (visible(sibling) ? text(sibling) : '') : sibling?.textContent ?? '';
          if (/^(?:起|以上|以下|[-–—~～至到]\s*(?:[¥￥]?\s*\d|$))/.test(adjacent.trim())) return;
        }
        return money(value.replace(label, ''));
      }).filter((price): price is number => price !== undefined);
      if (!prices.length || prices.length !== displayed.length) continue;
      const amount = prices[0];
      // A range or several conflicting prices at this priority cannot be reduced to one amount.
      return prices.every(price => price === amount) ? amount : undefined;
    }
    if (!allowCurrencyFallback) return;
    // Fallback for hashed CSS-module order rows whose non-strikethrough currency amount has no "price" class.
    const matches: { element: Element; amount: number }[] = [];
    for (const element of root.querySelectorAll('span, div, p, strong, b, em')) {
      if (!visible(element) || element.matches(paidSelector)) continue;
      if (ignoreRowspan && element.closest('td[rowspan]:not([rowspan="1"])')) continue;
      if (element.querySelector('div, p, li, table, tr, td')) continue;
      const value = priceText(element);
      if (!value || !/^[¥￥]\s*\d/.test(value)) continue;
      const amount = money(value);
      if (amount !== undefined) matches.push({ element, amount });
    }
    const outer = matches.filter(entry => !matches.some(other => other !== entry && other.element.contains(entry.element)));
    if (!outer.length) return;
    return outer.every(entry => entry.amount === outer[0].amount) ? outer[0].amount : undefined;
  }

  const paidUnitLabel = /^(?:商品实付单价|实付单价|实付款单价|实付价格\s*[/／]\s*件|实付(?:款)?\s*[/／]\s*件|每件实付(?:款)?|单件实付(?:款)?)\s*[：:]?\s*/;

  function paidUnitPrice(row: Element): number | undefined {
    const fieldSelector = '[data-paid-unit-price], .paid-unit-price, [class*="paidUnitPrice"], [class*="paid-unit-price"]';
    const amounts: number[] = [];
    for (const field of row.querySelectorAll(`${fieldSelector}, td, dt, label, span, div, p, strong, b`)) {
      // Only inspect field text after identifying a paid-unit marker or local label.
      const first = field.firstChild;
      const labeled = first?.nodeType === Node.TEXT_NODE && paidUnitLabel.test(normalize(first.textContent, 64));
      if ((!labeled && !field.matches(fieldSelector)) || !visible(field) || field.closest('td[rowspan]:not([rowspan="1"])')) continue;
      const value = priceText(field);
      if (!value || value.length > 64) continue;
      let amount = money(value.replace(paidUnitLabel, ''));
      if (amount === undefined && paidUnitLabel.test(value) && value.replace(paidUnitLabel, '') === '') {
        const next = field.nextElementSibling;
        if (next && visible(next) && !next.matches('td[rowspan]:not([rowspan="1"])')) amount = money(priceText(next));
      }
      if (amount !== undefined) amounts.push(amount);
    }
    return amounts.every(amount => amount === amounts[0]) ? amounts[0] : undefined;
  }

  function selectedVariant(doc: Document): string | undefined {
    const skuRoot = '[data-product-sku], [data-sku-group], .sku-selector, #J_isku, .tb-sku, [class*="SkuContent--"], [class*="skuSelector"], [class*="SkuSelector"]';
    const selected = '[aria-selected="true"], [aria-checked="true"], [aria-pressed="true"], input:checked, .selected, .is-selected, .tb-selected, [class*="--selected--"]';
    const options = Array.from(doc.querySelectorAll(`${selected}, [data-sku-selected="true"]`))
      .filter(option => option.matches('[data-sku-selected="true"]') || option.closest(skuRoot));
    const values = new Set<string>();
    for (const option of options) {
      const parent = option.parentElement?.closest(selected);
      if (parent && options.includes(parent) && visible(parent)) continue;
      const label = option instanceof HTMLInputElement ? Array.from(option.labels ?? []).find(visible) : undefined;
      if (!label && !visible(option)) continue;
      const value = normalize(text(label ?? option) || option.getAttribute('aria-label') || option.getAttribute('title'), 120);
      if (value) values.add(value);
    }
    return normalize(Array.from(values).join(' / '), 120) || undefined;
  }

  function metadata(doc: Document, property: string): string | undefined {
    return doc.querySelector(`meta[property="${property}"]`)?.getAttribute('content') ?? undefined;
  }

  function productRow(doc: Document): ImportRow | undefined {
    const baseHref = doc.URL || location.href;
    const variant = selectedVariant(doc);
    const image = firstImage(doc, [
      'img[data-product-image], [data-product-image] img, img#J_ImgBooth, #J_ImgBooth img',
      '.tb-booth img, img[itemprop="image"], [class*="MainPic--mainPic"] img, img[class*="MainPic--mainPic"]',
      '[class*="PicGallery--mainPic"] img, img[class*="PicGallery--mainPic"], [class*="mainPic"] img',
    ]);
    const displayPrice = listingPrice(doc, [
      '[data-product-price], [data-listing-price], #J_PromoPrice',
      '[class*="Price--priceText--"], [class*="Price--priceValue--"]',
      '#J_StrPrice, .tm-promo-price .tm-price, .tm-price-panel .tm-price',
      '[itemprop="offers"] [itemprop="price"], [itemtype$="/Product"] [itemprop="price"]',
    ]);
    const visibleTitle = firstText(doc, [
      '[data-product-title], [itemtype$="/Product"] [itemprop="name"], h1[itemprop="name"]',
      'h1#J_Title, #J_Title h1, #J_Title, .tb-main-title, .tb-detail-hd h1',
      '[class*="Title--title--"], [class*="ItemTitle--mainTitle--"], h1[class*="title"]',
    ], 300);
    const hasProductEvidence = Boolean(image || variant || displayPrice !== undefined);
    const heading = hasProductEvidence ? firstText(doc, ['main h1, h1'], 300) : '';
    const title = visibleTitle || heading || (hasProductEvidence ? normalize(metadata(doc, 'og:title'), 300) : '');
    if (!title) return;
    return { title, variant, image: image ?? imageUrl(metadata(doc, 'og:image'), baseHref), displayPrice };
  }

  const actionLinkText = /^(?:\[?交易快照\]?|查看交易快照|快照|再次购买|再来一单|再买一单|查看商品|查看宝贝|查看详情|商品详情|去评价|评价|追加评价|申请售后|退换|退款|退货退款|换货完成|查看物流|加入购物车|立即购买|确认收货|删除订单|联系卖家|找相似|运费险|发票|申请开票|打印|切回旧版|复制|投诉商家|公益宝贝|正品保证|假一赔四|极速退款|七天无理由退换|7天无理由退换|订单详情|联系客服|去支付宝中查看|收起更多订单信息|展开更多订单信息|包含退货宝等服务|发生交易争议时，可作为判断依据)$/;
  const orderNoiseText = /^(?:订单号|订单编号|成交时间|付款时间|发货时间|创建时间|交易成功|交易关闭|买家已付款|卖家已发货|等待买家付款|待发货|待收货|待评价|实付款|含运费|运费|小计|合计|共\s*\d+\s*件|店铺|客服|收货地址|收货信息|物流信息|付款详情|商品总价|店铺优惠|官方立减|淘金币抵扣|红包|订单信息|支付方式|支付宝交易号|花呗账单|订单服务|拍下宝贝|买家付款|卖家发货|确认收货)/;
  const serviceBadgeToken = /(?:退货宝|大促价保|价保|保价|不符包赔|假一赔四|极速退款|极速退货|7天无理由退换|七天无理由退换|7天无理由|运费险|正品保证|破损包退|坏单包退|坏果包赔|过敏包退|晚发赔|先用后付|买贵必赔|公益宝贝)/g;
  const statusBannerText = /^(?:换货成功|退款成功|退货成功|已确认收货|您已确认收货|交易成功|交易关闭|售后处理中|退款中)(?:\s|$)/;
  const skuPrefix = /^(?:颜色分类|颜色|尺码|尺寸|规格|套餐|款式|型号|版本|分类|净含量|容量|口味)\s*[：:]/;

  function isServiceOrStatusText(value: string): boolean {
    const cleaned = normalize(value, 200).replace(/[>›]+$/g, '').trim();
    if (!cleaned) return true;
    if (statusBannerText.test(cleaned)) return true;
    const remainder = cleaned.replace(serviceBadgeToken, '').replace(/[\s·•|/、，,;；]+/g, '');
    return remainder.length === 0;
  }

  function cleanTitle(value: string): string {
    const cleaned = normalize(value, 300);
    const bare = cleaned.replace(/\s*[>›]+$/g, '').trim();
    if (!bare || bare.length < 2) return '';
    if (actionLinkText.test(bare) || orderNoiseText.test(bare) || isServiceOrStatusText(bare)) return '';
    if (/^[¥￥]?\s*\d+(?:,\d{3})*(?:\.\d{1,2})?\s*元?$/.test(bare)) return '';
    if (/^[x×*]\s*\d+$/.test(bare)) return '';
    return cleaned;
  }

  function isProductLink(link: HTMLAnchorElement): boolean {
    if (!visible(link)) return false;
    const rawHref = link.getAttribute('href')?.trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) return false;
    let url: URL;
    try {
      url = new URL(link.href);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (mobileProductPaths.get(url.hostname) === url.pathname) return true;
    if (productHosts.includes(url.hostname) && /^\/(?:hk\/)?(?:item|item_o|detail)\.htm$/.test(url.pathname)) return true;
    if ((url.hostname === 'world.taobao.com' || url.hostname === 'world.tmall.com') && /^\/item\/\d+\.htm$/.test(url.pathname)) return true;
    if (orderHosts.includes(url.hostname) && snapshotPaths.some(path => url.pathname.startsWith(path))) return true;
    return false;
  }

  function inRecommendation(element: Element): boolean {
    const body = element.ownerDocument.body;
    for (let node: Element | null = element; node && node !== body; node = node.parentElement) {
      const marker = `${node.id} ${typeof node.className === 'string' ? node.className : ''} ${node.getAttribute('data-spm') ?? ''}`;
      if (/(?:recommend|guess-?you-?like|may-?like|hot-?sale|hot-?item|feeds?-?recommend|tb-recommend)/i.test(marker)) return true;
      const heading = node.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > header, :scope > [class*="title"], :scope > [class*="header"]');
      if (heading && /^(?:猜你喜欢|为您推荐|为你推荐|看了又看|热卖单品|大家都在买|掌柜热卖|相似商品|相关推荐)$/.test(normalize(text(heading), 32))) {
        return true;
      }
    }
    return false;
  }

  function isVariantCandidate(value: string, title: string): boolean {
    const bare = value.replace(/\s*[>›]+$/g, '').trim();
    if (!bare || bare.length < 2 || bare.length > 80 || bare === title) return false;
    if (actionLinkText.test(bare) || orderNoiseText.test(bare) || isServiceOrStatusText(bare)) return false;
    if (/^[¥￥]?\s*\d+(?:,\d{3})*(?:\.\d{1,2})?\s*元?$/.test(bare)) return false;
    if (/^[x×*]\s*\d+$/.test(bare)) return false;
    return true;
  }

  function extractVariant(row: Element, title: string, titleEl?: Element): string | undefined {
    const explicit = firstText(row, [
      '[data-order-item-variant], .order-item-variant, .sku-text, .item-sku, .item-props',
      '[class*="production-mod__sku"], [class*="item-mod__sku"], [class*="production-mod__item-props"]',
      '[class*="sku-info"], [class*="skuInfo"], [class*="SkuInfo"], [class*="itemSku"], [class*="item-props"]',
      '[class*="sku--"], [class*="Sku--"], [class*="spec--"], [class*="Spec--"], [class*="props--"], [class*="attr--"]',
    ], 120);
    if (explicit && isVariantCandidate(explicit, title)) return explicit;
    const parts: string[] = [];
    for (const el of row.querySelectorAll('span, div, p, dd, li')) {
      if (!visible(el) || el.querySelector('div, p, li')) continue;
      const value = normalize(text(el), 120);
      if (!value || value === title || !skuPrefix.test(value)) continue;
      if (!parts.some(existing => existing.includes(value) || value.includes(existing))) {
        parts.push(value);
      }
    }
    if (parts.length) return normalize(parts.join(' / '), 120) || undefined;
    // New Taobao/Tmall order detail pages display unprefixed SKUs (e.g. "清雾绿;M") directly below the title.
    if (titleEl) {
      let anchor: Element | null = titleEl;
      for (let step = 0; step < 2 && anchor && anchor !== row; step++, anchor = anchor.parentElement) {
        for (let sibling = anchor.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
          if (!visible(sibling)) continue;
          const value = normalize(text(sibling), 120);
          if (!value) continue;
          if (sibling.matches('button, a') || sibling.querySelector('button, img')) break;
          if (isVariantCandidate(value, title) && (/[;；/／，,]/.test(value) || value.length <= 32)) {
            return value;
          }
          break;
        }
      }
    }
  }

  function extractOrderImage(row: Element, productLinks: HTMLAnchorElement[]): string | undefined {
    const explicit = firstImage(row, [
      'img[data-order-item-image], [data-order-item-image] img, .order-item-image img, img.order-item-image',
      '[class*="production-mod__pic"] img, img[class*="production-mod__pic"], .item-pic img',
      '[class*="item-pic"] img, [class*="itemPic"] img, [class*="goods-pic"] img, [class*="goodsPic"] img, [class*="thumb"] img',
    ]);
    if (explicit) return explicit;
    for (const link of productLinks) {
      const linked = firstImage(link, ['img']);
      if (linked) return linked;
    }
    for (const img of row.querySelectorAll<HTMLImageElement>('img')) {
      if (isProductThumb(img, 36)) return readImageUrl(img);
    }
    for (const box of row.querySelectorAll('[class*="pic"], [class*="Pic"], [class*="img"], [class*="Img"], [class*="thumb"], [class*="Thumb"]')) {
      const bg = backgroundImageUrl(box);
      if (bg) return bg;
    }
  }

  const orderPriceSelectors = [
    '[data-listing-price], .listing-price, .original-price, .item-original-price',
    '[class*="price-mod__price"], [class*="item-price"], [class*="itemPrice"], [class*="unit-price"], [class*="unitPrice"], [class*="goods-price"], [class*="goodsPrice"]',
    '[class*="price--"], [class*="Price--"]',
  ];

  function orderRows(doc: Document): ImportRow[] {
    const rowSelector = [
      '[data-order-item]',
      '[data-spm="order-item"]',
      '.order-item',
      '.order-product',
      '.trade-order-item',
      '[class*="suborder-mod__production"]',
      '[class*="bought-table-mod__order-item"]',
      '[class*="suborder"]',
      '[class*="sub-order"]',
      '[class*="subOrder"]',
      '[class*="order-detail-item"]',
      '[class*="goods-item"]',
      '[class*="goodsItem"]',
      '[class*="product-item"]',
      '[class*="productItem"]',
      'tr',
    ].join(', ');
    const titleSelector = [
      '[data-order-item-title]',
      '.order-item-title',
      '.item-title a',
      '.item-title',
      '.production-title',
      '[class*="production-mod__title"]',
      '[class*="item-mod__title"]',
      '[class*="item-title"]',
      '[class*="itemTitle"]',
      '[class*="goods-title"]',
      '[class*="goodsTitle"]',
      '[class*="product-title"]',
      '[class*="productTitle"]',
    ].join(', ');

    const rows = new Map<Element, ImportRow>();
    // Stage 1: explicit order-row containers and table rows.
    for (const row of doc.querySelectorAll(rowSelector)) {
      if (!visible(row) || inRecommendation(row)) continue;
      const names = Array.from(row.querySelectorAll(titleSelector)).filter(element => visible(element) && cleanTitle(text(element)));
      const productLinks = Array.from(row.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(isProductLink);
      const titledLinks = productLinks.filter(link => cleanTitle(text(link)));
      const titles = Array.from(new Set([...names, ...titledLinks]));
      const leafTitles = titles.filter(name => !titles.some(other => other !== name && name.contains(other)));
      const uniqueByText = new Map<string, Element>();
      for (const candidate of leafTitles) {
        const value = cleanTitle(text(candidate));
        if (value && !uniqueByText.has(value)) uniqueByText.set(value, candidate);
      }
      // A containing order can have several product lines. Extract fields only from one line at a time.
      if (uniqueByText.size !== 1) continue;
      const [[title, name]] = Array.from(uniqueByText.entries());
      // Legacy table layouts can place the amount in a sibling column of the product cell.
      if (!row.matches('tr') && name.closest(rowSelector) !== row) continue;
      const previous = rows.get(name);
      if (!previous && rows.size === 20) continue;
      const variant = extractVariant(row, title, name);
      const image = extractOrderImage(row, productLinks);
      const price = paidUnitPrice(row);
      const displayPrice = listingPrice(row, orderPriceSelectors, true, true);
      rows.set(name, {
        title,
        variant: variant ?? previous?.variant,
        image: image ?? previous?.image,
        price: price ?? previous?.price,
        displayPrice: displayPrice ?? previous?.displayPrice,
      });
    }
    if (rows.size) return Array.from(rows.values());

    // Stage 2: link-anchored extraction for modern div-based order layouts with hashed CSS classes.
    const allTitleLinks = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'))
      .filter(link => isProductLink(link) && !inRecommendation(link) && cleanTitle(text(link)));
    const seenLinkKeys = new Set<string>();
    const linkRows: ImportRow[] = [];
    const orderLevelSummary = /(?:收货地址|收货信息|订单信息|订单编号|实付款|应付总额|买家留言|付款详情|商品总价|查看交易快照|再买一单|拍下宝贝|买家付款|支付宝交易号)/;
    for (const link of allTitleLinks) {
      if (linkRows.length === 20) break;
      const title = cleanTitle(text(link));
      if (!title) continue;
      let bestCard: Element = link.parentElement ?? link;
      let foundThumb = false;
      for (let depth = 0, cur: Element | null = link.parentElement; cur && cur !== doc.body && cur !== doc.documentElement && depth < 8; depth++, cur = cur.parentElement) {
        if (cur.matches('main, table, tbody')) break;
        const distinctTitles = new Set(
          allTitleLinks.filter(other => cur.contains(other)).map(other => cleanTitle(text(other))),
        );
        if (distinctTitles.size > 1) break;
        const thumbCount = Array.from(cur.querySelectorAll<HTMLImageElement>('img')).filter(img => isProductThumb(img, 36)).length;
        if (thumbCount > 1) break;
        if (foundThumb) {
          const alreadyHasPrice = paidUnitPrice(bestCard) !== undefined || listingPrice(bestCard, orderPriceSelectors, true, true) !== undefined;
          if (!alreadyHasPrice && !orderLevelSummary.test(normalize(text(cur), 600))) bestCard = cur;
          break;
        }
        if (thumbCount === 1) {
          bestCard = cur;
          foundThumb = true;
          continue;
        }
        if (depth < 5 && !orderLevelSummary.test(normalize(text(cur), 600))) bestCard = cur;
      }
      const cardLinks = Array.from(bestCard.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(isProductLink);
      const variant = extractVariant(bestCard, title, link);
      const dedupeKey = `${title}\0${variant ?? ''}`;
      if (seenLinkKeys.has(dedupeKey)) continue;
      seenLinkKeys.add(dedupeKey);
      linkRows.push({
        title,
        variant,
        image: extractOrderImage(bestCard, cardLinks),
        price: paidUnitPrice(bestCard),
        displayPrice: listingPrice(bestCard, orderPriceSelectors, true, true),
      });
    }
    if (linkRows.length) return linkRows;

    // Stage 3: thumbnail-anchored extraction for SPA order pages that use onClick instead of product links.
    const thumbs: { el: Element; image: string }[] = [];
    for (const img of doc.querySelectorAll<HTMLImageElement>('img')) {
      if (!isProductThumb(img, 44) || inRecommendation(img)) continue;
      const src = readImageUrl(img);
      if (src) thumbs.push({ el: img, image: src });
    }
    if (!thumbs.length) {
      for (const box of doc.querySelectorAll('div, span, a')) {
        if (inRecommendation(box) || box.querySelector('img')) continue;
        const bg = backgroundImageUrl(box);
        if (bg && isAliImageHost(bg) && isThumbBox(box, 44)) thumbs.push({ el: box, image: bg });
      }
    }
    const seenThumbCards = new Set<Element>();
    const thumbRows: ImportRow[] = [];
    for (const thumb of thumbs) {
      if (thumbRows.length === 20) break;
      let card: Element | null = null;
      for (let depth = 0, cur: Element | null = thumb.el.parentElement; cur && cur !== doc.body && cur !== doc.documentElement && depth < 7; depth++, cur = cur.parentElement) {
        if (cur.matches('main, table, tbody')) break;
        const thumbsInside = thumbs.filter(other => cur.contains(other.el));
        if (thumbsInside.length > 1) break;
        const summary = normalize(text(cur), 600);
        if (card && orderLevelSummary.test(summary)) break;
        if (summary.length >= 4) {
          card = cur;
          const hasPrice = paidUnitPrice(cur) !== undefined || listingPrice(cur, orderPriceSelectors, true, true) !== undefined;
          if (summary.length >= 12 && hasPrice) break;
        }
      }
      if (!card || seenThumbCards.has(card)) continue;
      seenThumbCards.add(card);
      let title = '';
      let titleEl: Element | undefined;
      for (const selector of [
        titleSelector,
        '[class*="title"], [class*="Title"], [class*="name"], [class*="Name"], h2, h3, h4',
      ]) {
        for (const el of card.querySelectorAll(selector)) {
          if (!visible(el)) continue;
          const candidate = cleanTitle(text(el));
          if (!candidate || skuPrefix.test(candidate)) continue;
          title = candidate;
          titleEl = el;
          break;
        }
        if (title) break;
      }
      if (!title) {
        let best = '';
        let bestEl: Element | undefined;
        for (const el of card.querySelectorAll('a, div, span, p')) {
          if (!visible(el)) continue;
          const hasBlockOrSkuChild = Array.from(el.children).some(child => {
            if (/^(?:DIV|P|UL|OL|LI|TABLE|TR|TD|SECTION|ARTICLE|H[1-6])$/.test(child.tagName)) return true;
            const childText = normalize(text(child), 120);
            return skuPrefix.test(childText) || money(childText) !== undefined;
          });
          if (hasBlockOrSkuChild) continue;
          const candidate = cleanTitle(text(el));
          if (candidate.length < 4 || skuPrefix.test(candidate)) continue;
          if (candidate.length > best.length) {
            best = candidate;
            bestEl = el;
          }
        }
        title = best;
        titleEl = bestEl;
      }
      if (!title) continue;
      thumbRows.push({
        title,
        variant: extractVariant(card, title, titleEl),
        image: thumb.image,
        price: paidUnitPrice(card),
        displayPrice: listingPrice(card, orderPriceSelectors, true, true),
      });
    }
    return thumbRows;
  }

  function collectOrderRows(): ImportRow[] {
    const direct = orderRows(document);
    if (direct.length) return direct;
    for (const frame of document.querySelectorAll('iframe')) {
      try {
        const frameDoc = frame.contentDocument;
        if (!frameDoc) continue;
        const found = orderRows(frameDoc);
        if (found.length) return found;
      } catch {
        // Cross-origin frames cannot be read.
      }
    }
    if (snapshotPaths.some(path => location.pathname.startsWith(path))) {
      const snap = productRow(document);
      if (snap) return [snap];
    }
    return [];
  }

  const product = isOrder ? undefined : productRow(document);
  const rows = isOrder ? collectOrderRows() : product ? [product] : [];
  const prefix = '#taobao-import=';
  while (rows.length) {
    const fragment = prefix + encodeURIComponent(JSON.stringify(rows));
    if (fragment.length <= 80 * 1024) {
      location.assign(destination + fragment);
      return;
    }
    rows.pop();
  }
  alert('未找到可导入的商品。请确认页面已加载完成，或打开淘宝/天猫商品详情页、订单详情页、「已买到的宝贝」后重试。');
}

export function taobaoBookmark(origin: string): string {
  const url = new URL(origin);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new TypeError('The wardrobe origin must use HTTP or HTTPS');
  }
  const destination = new URL('/wardrobe', url.origin).href;
  const script = `(${importVisibleTaobaoProducts.toString()})(${JSON.stringify(destination)})`;
  return `javascript:${encodeURIComponent(script)}`;
}
