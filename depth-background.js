/* NASA/Tycho cube textures from Cesium; see assets/skybox/README.md. */
(() => {
  const surface = document.createElement('canvas');
  const maxPixelRatio = new URLSearchParams(location.search).has('android') ? 1 : 2;
  const gl = surface.getContext('webgl', {alpha:false, antialias:false, preserveDrawingBuffer:true});
  let ready = false, program, angles, aspect, lastFrame = '';
  const redraw = () => { if (typeof draw === 'function') draw(); };
  window.drawAtlasBackdrop = (context, {w,h,yaw,pitch}) => {
    if (!ready || !w || !h) return false;
    const ratio = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
    const width = Math.max(1, Math.round(w*ratio)), height = Math.max(1, Math.round(h*ratio));
    const frame = `${width}:${height}:${yaw}:${pitch}`;
    if (frame !== lastFrame) {
      if (surface.width !== width || surface.height !== height) { surface.width=width; surface.height=height; }
      gl.viewport(0,0,width,height);
      gl.useProgram(program);
      gl.uniform2f(angles,yaw,pitch);
      gl.uniform1f(aspect,w/h);
      gl.drawArrays(gl.TRIANGLES,0,6);
      lastFrame=frame;
    }
    context.drawImage(surface,0,0,w,h);
    return true;
  };
  if (!gl) return; // app.js supplies fallback stars on browsers without WebGL.
  surface.addEventListener('webglcontextlost', event => { event.preventDefault(); ready=false; redraw(); });
  surface.addEventListener('webglcontextrestored', () => initialize());
  function shader(type,source) {
    const item=gl.createShader(type);
    gl.shaderSource(item,source); gl.compileShader(item);
    if (!gl.getShaderParameter(item,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(item));
    return item;
  }
  async function initialize() {
    ready=false; lastFrame='';
    try {
      program=gl.createProgram();
      const vertex=shader(gl.VERTEX_SHADER,`
        attribute vec2 position; varying vec2 uv;
        void main(){uv=position; gl_Position=vec4(position,0.0,1.0);}
      `);
      const fragment=shader(gl.FRAGMENT_SHADER,`
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        varying vec2 uv; uniform samplerCube stars; uniform vec2 angles; uniform float aspect;
        float hash3(vec3 p) {
          p=fract(p*0.1031);
          p+=dot(p,p.yzx+33.33);
          return fract((p.x+p.y)*p.z);
        }
        float noise3(vec3 p) {
          vec3 i=floor(p), f=fract(p);
          f=f*f*(3.0-2.0*f);
          return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),
                         mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
                     mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),
                         mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);
        }
        float clouds(vec3 p) {
          return 0.57*noise3(p)+0.28*noise3(p*2.03)+0.15*noise3(p*4.09);
        }
        void main(){
          // Fixed field of view: distant stars rotate but never pan or zoom.
          vec3 ray=normalize(vec3(uv.x*aspect*0.57735,uv.y*0.57735,1.0));
          float cp=cos(angles.y),sp=sin(angles.y),cy=cos(angles.x),sy=sin(angles.x);
          ray=vec3(ray.x,cp*ray.y+sp*ray.z,-sp*ray.y+cp*ray.z);
          ray=vec3(cy*ray.x+sy*ray.z,ray.y,-sy*ray.x+cy*ray.z);
          vec3 sampleColor=textureCube(stars,ray).rgb;
          float luminance=dot(sampleColor,vec3(0.2126,0.7152,0.0722));
          // Lift faint stars and retain their texture colors, while leaving black space dark.
          vec3 vivid=max(vec3(luminance)+(sampleColor-vec3(luminance))*1.7,0.0);
          vivid*=1.0+1.5*(1.0-smoothstep(0.15,0.65,luminance));
          // A subtle cool-to-warm variation gives nearly neutral stars more color.
          float hue=0.5+0.5*sin(ray.x*13.0+ray.y*19.0+ray.z*11.0);
          vec3 tint=mix(vec3(0.65,0.82,1.0),vec3(1.0,0.78,0.58),hue);
          vivid=mix(vivid,vivid*tint,0.32);
          // A textured galactic cloud follows the sky direction as the camera rotates.
          float band=1.0-smoothstep(0.08,0.62,abs(dot(ray,normalize(vec3(0.45,0.72,0.04)))));
          float detail=clouds(ray*5.0+vec3(4.0,7.0,2.0));
          float wisps=smoothstep(0.22,0.72,detail)*band;
          float colorMix=noise3(ray*3.5+vec3(8.0,1.0,5.0));
          vec3 nebula=mix(vec3(0.06,0.28,0.48),vec3(0.48,0.10,0.32),colorMix);
          vivid+=nebula*wisps*1.65;
          gl_FragColor=vec4(clamp(vivid,0.0,1.0),1.0);
        }
      `);
      gl.attachShader(program,vertex); gl.attachShader(program,fragment); gl.linkProgram(program);
      gl.deleteShader(vertex); gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const buffer=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
      const position=gl.getAttribLocation(program,'position');
      gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
      angles=gl.getUniformLocation(program,'angles'); aspect=gl.getUniformLocation(program,'aspect');
      const texture=gl.createTexture();
      const images=await Promise.all(['px','mx','py','my','pz','mz'].map(face=>new Promise((resolve,reject)=>{
        const image=new Image(); image.onload=()=>resolve(image);
        image.onerror=()=>reject(new Error(`Missing skybox face: ${face}`));
        image.src=`assets/skybox/tycho2t3_80_${face}.jpg`;
      })));
      if (gl.isContextLost()) return;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_CUBE_MAP,texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
      images.forEach((image,index)=>gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+index,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,image));
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(program,'stars'),0);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('Skybox texture upload failed');
      ready=true; redraw();
    } catch(error) { console.warn('Atlas skybox unavailable; using fallback stars.',error); redraw(); }
  }
  initialize();
})();

