// Optional catalogue enhancements. No dependency on checkout, rewards or a buyer session.
window.dogoMarketExtras=({rpc,node,money,buyer,productCard})=>{
  const base='https://uzwomzkzqrpiumtnniik.supabase.co/storage/v1/object/public/';
  const load=(ids,personal=false)=>rpc('marketplace_extras',{ids},personal);
  function offer(x){
    if(!x?.was_price || x.offer_ends && Date.parse(x.offer_ends)<=Date.now())return null;
    const tag=node('span',x.offer_ends?'Flash sale':'Everyday offer','market-offer');
    tag.append(' · Was ',node('s',money(x.was_price)));
    return tag;
  }
  function decorate(cards,data){
    const groups=new Set();
    for(const card of cards){
      const x=data.find(row=>row.product_id===card.dataset.pid);
      if(!x)continue;
      const group=card.dataset.store+':'+x.group;
      if(x.group && groups.has(group)){card.hidden=true;continue;}
      groups.add(group);
      if(card.dataset.decorated)continue;
      card.dataset.decorated='1';
      const price=card.querySelector('.price'),tag=offer(x);
      if(tag)price.append(document.createElement('br'),tag);
      if(x.rating)price.append(node('small',' · ★ '+x.rating));
      if(x.verified)card.querySelector('a').append(node('span',' ✓ Verified shop','market-verified'));
    }
  }
  async function cards(grid){
    const rows=[...grid.querySelectorAll('[data-pid]')];
    if(!rows.length)return;
    const data=[];
    for(let i=0;i<rows.length;i+=60)data.push(...await load(rows.slice(i,i+60).map(c=>c.dataset.pid)));
    decorate(rows,data);
  }
  async function offers(){
    const rows=await rpc('marketplace_offers',{});
    if(!rows.length)return;
    const info=await load(rows.map(p=>p.product_id));
    const section=node('section',null,'market-promos');
    section.id='market-offers';
    for(const flash of [true,false]){
      const grid=node('div',null,'products');
      for(const p of rows){
        const x=info.find(r=>r.product_id===p.product_id);
        if(offer(x)&&!!x.offer_ends===flash)grid.append(productCard(p));
      }
      if(grid.children.length){
        decorate([...grid.children],info);
        section.append(node('h2',flash?'Flash sales':'Everyday offers'),grid);
      }
    }
    if(section.children.length && !document.querySelector('#search').value)document.getElementById('shop-section').before(section);
  }
  function discussion(pid,x,box){
    const like=node('button',(x.liked?'♥ Liked':'♡ Like')+' · '+x.likes,'dogo-btn dogo-btn--outline');
    const status=node('p','');status.setAttribute('role','status');
    async function act(action,body){
      if(!buyer.requireAccount()||box.inert)return;
      box.inert=true;
      try{
        await rpc('market_react',{pid,action,body},true);
        const [current]=await load([pid],true);
        if(!current)throw Error();
        discussion(pid,current,box);
      }catch{status.textContent='Could not update this product. Check your connection and retry.';}
      finally{box.inert=false;}
    }
    like.type='button';like.onclick=()=>act(x.liked?'unlike':'like');
    box.replaceChildren(like,node('h4','Questions & comments'));
    const input=node('textarea',null,'dogo-input');
    input.maxLength=500;input.minLength=2;input.required=true;input.placeholder='Write a public comment';
    input.setAttribute('aria-label',input.placeholder);
    for(const c of x.comments||[]){
      box.append(node('p',c.comment));
      if(c.mine){
        input.value=c.comment;
        const remove=node('button','Remove my comment','dogo-btn dogo-btn--outline');
        remove.type='button';remove.onclick=()=>act('remove');box.append(remove);
      }
    }
    const form=node('form',null);
    form.append(input,node('button',input.value?'Update comment':'Post comment','dogo-btn dogo-btn--outline'));
    form.onsubmit=e=>{e.preventDefault();if(input.value.trim().length>=2)act('comment',input.value.trim());else status.textContent='Enter at least two characters.';};
    box.append(form,status);
  }
  async function details(p,d,bar){
    const [x]=await load([p.product_id],!!buyer.id);
    if(!x||!bar.isConnected)return;
    const add=el=>d.insertBefore(el,bar),tag=offer(x);
    if(tag){
      d.querySelector('.pd-head').append(tag);
      if(x.offer_ends)add(node('p','Ends '+new Date(x.offer_ends).toLocaleString()));
    }
    if(x.verified)add(node('p','✓ Verified shop · Approved for Dogo Market','market-verified'));
    const gallery=node('div',null,'product-actions');
    let main=d.firstElementChild;
    for(const src of new Set([p.photo_url,...(x.gallery||[])])){
      if(typeof src!=='string'||!src.startsWith(base+'product-photos/'))continue;
      const b=node('button',null),t=node('img',null);t.src=src;t.alt='View photo '+(gallery.children.length+1);
      t.width=t.height=56;t.style.objectFit='cover';b.type='button';
      b.onclick=()=>{const photo=node('img',null);photo.src=src;photo.alt=p.name;main.replaceWith(photo);main=photo;};
      b.append(t);gallery.append(b);
    }
    if(gallery.children.length>(p.photo_url?1:0))add(gallery);
    if(x.video && /^[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.mp4$/.test(x.video)){
      const video=node('video',null);video.controls=true;video.preload='none';video.playsInline=true;
      video.src=base+'market-media/'+x.video;add(video);
      document.getElementById('product-dialog').addEventListener('close',()=>video.pause(),{once:true});
    }
    if(x.size_guide){const guide=node('details',null);guide.append(node('summary','Size guide'),node('p',x.size_guide));add(guide);}
    add(node('h4',x.rating?'★ '+x.rating+' from buyers':'No reviews yet'));
    for(const r of x.reviews||[])add(node('p','★'.repeat(r.rating)+' '+r.comment));
    if(Number.isInteger(x.likes)){
      const box=node('div',null,'market-discussion');add(box);discussion(p.product_id,x,box);
    }
  }
  return {cards,details,offers};
};
