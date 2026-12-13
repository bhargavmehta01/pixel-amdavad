// OpenSeadragon still owns tile selection, blending, cache eviction and export.
// A single background painter can reuse one cell for many successive zooms.
function atlasSource(layer=false) {
  const plan=layer===true;
  const fallback = OpenSeadragon.TileSource.prototype;
  const jobs = new Map();
  let painter, serial = 0;
  const capable = window.OffscreenCanvas && window.Worker && window.DecompressionStream;
  function start() {
    painter = new Worker('/paint.js?v=9');
    painter.onmessage = ({data:{id,image,error}}) => {
      const job = jobs.get(id);
      if (!job) return image?.close();
      jobs.delete(id);
      if (error) useParent(job);
      else job.finish(image,null,null);
    };
    painter.onerror = () => {
      painter.terminate();
      painter = null;
      for (const job of jobs.values()) useParent(job);
      jobs.clear();
    };
  }
  // Keep an overview available even on browsers without worker canvas support.
  function useParent(job) {
    const [level,x,y] = job.userData.tile;
    const factor = 2**(level-15);
    const im = job.userData.image = new Image();
    im.onload = () => {
      const c = document.createElement('canvas');
      c.width=c.height=512;
      const g=c.getContext('2d');
      g.imageSmoothingQuality='high';
      g.drawImage(im,-512*(x%factor),-512*(y%factor),512*factor,512*factor);
      job.finish(c,null,null);
    };
    im.onerror = () => job.finish(null,null,'Overview unavailable');
    im.src = (plan?'/plan/15/':'/overview/15/')+Math.floor(x/factor)+'_'+Math.floor(y/factor)+'.webp';
  }
  return {
    width:1048576, height:524288, tileSize:512, minLevel:9, maxLevel:20,
    getTileUrl(level,x,y) {
      return level<=15 ? (plan?'/plan/':'/overview/')+level+'/'+x+'_'+y+'.webp' : (plan?'draw:p':layer?'draw:t':'draw:a')+level+','+x+','+y;
    },
    downloadTileStart(job) {
      if (!job.src.startsWith('draw:')) return fallback.downloadTileStart(job);
      const tile = job.userData.tile = job.src.slice(6).split(',').map(Number);
      if (!capable) return useParent(job);
      const id = job.userData.id = ++serial;
      try {
        if (!painter) start();
        jobs.set(id,job);
        const [level,x,y]=tile;
        const shift=2**(level-16);
        painter.postMessage({id,tile:[level-1,x-32*shift,y-16*shift,false,layer]});
      } catch {
        jobs.delete(id);
        useParent(job);
      }
    },
    downloadTileAbort(job) {
      jobs.delete(job.userData.id);
      fallback.downloadTileAbort(job);
    }
  };
}
