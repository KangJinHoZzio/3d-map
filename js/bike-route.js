// 서울고사거리 → 세빛섬 → 신반포역 따릉이 경로를 지도에 그린다. 자료는 data/bike-route.json
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const KINDS = [ [ '자전거도로', '#0a8f4d' ], [ '일반 도로', '#e8590c' ], [ '보행로·횡단(끌고 가기)', '#7048e8' ] ];
const START = 4333;
const RIDE = 15 / 3.6, WALK = 4 / 3.6; // 시간 어림에 쓰는 속도(m/s)
const LIFT = 3; // 땅에 묻히지 않게 띄우는 높이(m)
const STEP = 5; // 경로를 나누는 간격(m)
const EYE = 2.6; // 타고 가는 시점의 눈높이(m). 땅 자료가 거칠어 실제보다 조금 높인다

function label( text, background, { size = 0.03, dot = false, edge = '#fff' } = {} ) {

	const canvas = document.createElement( 'canvas' ), context = canvas.getContext( '2d' ), font = '600 44px system-ui, "Malgun Gothic", sans-serif';
	context.font = font;
	const width = dot ? 80 : Math.ceil( context.measureText( text ).width ) + 48, height = dot ? 80 : 98;
	canvas.width = width;
	canvas.height = height;
	context.font = font;
	context.fillStyle = background;
	context.strokeStyle = edge;
	context.lineWidth = 5;
	context.beginPath();
	if ( dot ) context.arc( 40, 40, 36, 0, Math.PI * 2 );
	else { context.roundRect( 4, 4, width - 8, 66, 16 ); }
	context.fill();
	context.stroke();
	if ( ! dot ) { // 아래쪽 꼭지

		context.beginPath();
		context.moveTo( width / 2 - 13, 70 );
		context.lineTo( width / 2, 96 );
		context.lineTo( width / 2 + 13, 70 );
		context.fill();

	}

	context.fillStyle = '#fff';
	context.textAlign = 'center';
	context.textBaseline = 'middle';
	context.fillText( text, width / 2, dot ? 43 : 39 );
	const map = new THREE.CanvasTexture( canvas );
	map.colorSpace = THREE.SRGBColorSpace;
	const sprite = new THREE.Sprite( new THREE.SpriteMaterial( { map, depthTest: false, sizeAttenuation: false, fog: false } ) );
	sprite.center.set( 0.5, dot ? 0.5 : 0 );
	sprite.scale.set( size * width / height, size, 1 );
	sprite.renderOrder = 20;
	return sprite;

}

export async function createBikeRoute( { scene, camera, controls, groundAt, origin, refresh } ) {

	const $ = ( id ) => document.getElementById( id );
	const response = await fetch( 'data/bike-route.json', { cache: 'no-cache' } );
	if ( ! response.ok ) throw new Error( 'bike-route.json: ' + response.status );
	const { go, back, stations } = await response.json();

	// ---- 일정한 간격의 점으로 나눈다 ----

	const samples = []; // { x, z, d, kind }
	let total = 0, island = 0;
	for ( const line of [ go, back ] ) {

		line.forEach( ( [ px, py, kind ], i ) => {

			const x = px - origin.x, z = origin.y - py;
			if ( ! i ) { samples.push( { x, z, d: total, kind: line[ 1 ][ 2 ] } ); return; }
			const last = samples.at( - 1 ), length = Math.hypot( x - last.x, z - last.z ), n = Math.max( 1, Math.ceil( length / STEP ) );
			for ( let k = 1; k <= n; k ++ ) samples.push( { x: last.x + ( x - last.x ) * k / n, z: last.z + ( z - last.z ) * k / n, d: total + length * k / n, kind } );
			total += length;

		} );
		if ( line === go ) island = total;

	}

	const lengths = [ 0, 0, 0 ];
	let seconds = 0;
	samples.forEach( ( s, i ) => {

		const d = i ? s.d - samples[ i - 1 ].d : 0;
		lengths[ s.kind ] += d;
		seconds += d / ( s.kind === 2 ? WALK : RIDE );
		s.time = seconds;

	} );
	const minutesAt = ( d ) => samples[ indexAt( d ) ].time / 60;

	function indexAt( d ) {

		let low = 0, high = samples.length - 1;
		while ( low < high ) { const mid = ( low + high ) >> 1; if ( samples[ mid ].d < d ) low = mid + 1; else high = mid; }
		return low;

	}

	// ---- 지도 위 표시 ----

	const group = new THREE.Group();
	group.visible = false;
	scene.add( group );

	const style = { worldUnits: false, vertexColors: true, fog: false };
	const materials = [
		new LineMaterial( { ...style, vertexColors: false, color: '#ffffff', linewidth: 9, depthWrite: false } ),
		new LineMaterial( { ...style, linewidth: 5.5, polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2 } ),
		new LineMaterial( { ...style, linewidth: 4, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false } ) // 건물에 가린 곳도 옅게 보인다
	];
	const lines = materials.map( ( material, i ) => {

		const line = new LineSegments2( new LineSegmentsGeometry(), material );
		line.renderOrder = [ 1, 2, 3 ][ i ];
		line.frustumCulled = false;
		group.add( line );
		return line;

	} );

	const spots = []; // 이름표
	function addSpot( sprite, x, z, near = false ) {

		sprite.position.set( x, 0, z );
		group.add( sprite );
		spots.push( { sprite, near } );

	}

	for ( const s of stations ) {

		const x = s.x - origin.x, z = origin.y - s.y;
		if ( s.id === START ) addSpot( label( '출발·도착 4333', '#1c7ed6', { size: 0.042 } ), x, z );
		else {

			addSpot( label( '따', '#2f9e44', { size: 0.018, dot: true } ), x, z );
			addSpot( label( `${ s.id } ${ s.name }`, '#2b8a3e', { size: 0.032 } ), x, z, true );

		}

	}

	// 타고 가는 시점에서 땅에 깔리는 길. 땅 조각의 삼각형과 같은 높이를 써서 묻히지 않게 한다.
	const CELL = 20;
	function surfaceAt( x, z ) {

		const i = Math.floor( x / CELL ) * CELL, j = Math.ceil( z / CELL ) * CELL, s = ( x - i ) / CELL, t = ( j - z ) / CELL;
		const a = groundAt( i + CELL, j ), b = groundAt( i, j - CELL );
		if ( s + t <= 1 ) { const c = groundAt( i, j ); return c + ( a - c ) * s + ( b - c ) * t; }
		const c = groundAt( i + CELL, j - CELL );
		return c + ( b - c ) * ( 1 - s ) + ( a - c ) * ( 1 - t );

	}

	const path = new THREE.Mesh( new THREE.BufferGeometry(), new THREE.MeshBasicMaterial( { vertexColors: true, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: - 4, polygonOffsetUnits: - 4 } ) );
	path.frustumCulled = false;
	path.visible = false;
	group.add( path );

	function buildPath() {

		const position = [], color = [], index = [], palette = KINDS.map( ( [ , c ] ) => new THREE.Color( c ) );
		samples.forEach( ( s, i ) => {

			const a = samples[ Math.max( 0, i - 1 ) ], b = samples[ Math.min( samples.length - 1, i + 1 ) ], length = Math.hypot( b.x - a.x, b.z - a.z ) || 1;
			const nx = - ( b.z - a.z ) / length, nz = ( b.x - a.x ) / length, c = palette[ s.kind ];
			for ( const side of [ - 0.5, 0.5 ] ) { const x = s.x + nx * side, z = s.z + nz * side; position.push( x, surfaceAt( x, z ) + 0.15, z ); color.push( c.r, c.g, c.b ); }
			if ( i ) { const k = i * 2; index.push( k - 2, k - 1, k, k, k - 1, k + 1 ); }

		} );
		path.geometry.dispose();
		path.geometry = new THREE.BufferGeometry();
		path.geometry.setAttribute( 'position', new THREE.Float32BufferAttribute( position, 3 ) );
		path.geometry.setAttribute( 'color', new THREE.Float32BufferAttribute( color, 3 ) );
		path.geometry.setIndex( index );

	}

	const end = samples[ indexAt( island ) ];
	addSpot( label( '세빛섬', '#d6336c', { size: 0.042 } ), end.x, end.z );
	const rider = label( '🚲', '#ffffff', { size: 0.05, dot: true, edge: '#212529' } );
	rider.renderOrder = 21;
	group.add( rider );

	// ---- 안내 창 ----

	const km = ( m ) => ( m / 1000 ).toFixed( 1 ) + 'km';
	$( 'route-summary' ).textContent = `세빛섬까지 ${ km( island ) } · 약 ${ Math.round( minutesAt( island ) ) }분, 왕복 ${ km( total ) } · 약 ${ Math.round( seconds / 60 ) }분`;
	KINDS.forEach( ( [ name, color ], i ) => {

		if ( ! lengths[ i ] ) return;
		const chip = document.createElement( 'i' ), item = document.createElement( 'span' );
		chip.style.background = color;
		item.append( chip, `${ name } ${ km( lengths[ i ] ) }` );
		$( 'route-kinds' ).append( item );

	} );
	const slider = $( 'route-position' );
	slider.max = Math.round( total );

	let levels = [], position = 0, playing = false, pause = 0, countdown = 0; // countdown: 저절로 출발하기까지 남은 시간(초)

	function drawGraph() {

		// 땅 자료가 20m 간격이라 앞뒤 50m를 평균해 잔물결을 줄인다.
		const raw = samples.map( ( s ) => groundAt( s.x, s.z ) );
		levels = samples.map( ( s ) => {

			let sum = 0, n = 0;
			for ( let i = indexAt( s.d - 50 ); i < samples.length && samples[ i ].d <= s.d + 50; i ++ ) { sum += raw[ i ]; n ++; }
			return sum / n;

		} );
		const flat = levels.every( ( v ) => v === 0 );
		$( 'route-graph' ).toggleAttribute( 'hidden', flat );
		$( 'route-flat' ).hidden = ! flat;
		if ( flat ) return;
		const top = Math.ceil( ( Math.max( ...levels ) + 3 ) / 10 ) * 10, X = ( d ) => ( d / total * 300 ).toFixed( 1 ), Y = ( v ) => ( 70 - Math.max( 0, v ) / top * 60 ).toFixed( 1 );
		let svg = '';
		for ( let i = 1, from = 0; i <= samples.length; i ++ ) {

			if ( i < samples.length && samples[ i ].kind === samples[ from + 1 ].kind ) continue;
			const part = samples.slice( from, i ).map( ( s, k ) => `${ X( s.d ) },${ Y( levels[ from + k ] ) }` ).join( ' ' ), color = KINDS[ samples[ i - 1 ].kind ][ 1 ];
			svg += `<polygon points="${ X( samples[ from ].d ) },70 ${ part } ${ X( samples[ i - 1 ].d ) },70" fill="${ color }" opacity=".25"/><polyline points="${ part }" fill="none" stroke="${ color }" stroke-width="2"/>`;
			from = i - 1;
			if ( i === samples.length ) break;

		}

		svg += `<text x="0" y="9">${ top }m</text><text x="${ X( island ) }" y="82" text-anchor="middle">세빛섬</text><text x="0" y="82">출발</text><text x="300" y="82" text-anchor="end">도착</text>`;
		svg += `<line x1="${ X( island ) }" x2="${ X( island ) }" y1="10" y2="70" stroke="#999" stroke-dasharray="3 3"/><line id="route-cursor" y1="6" y2="70" stroke="#212529" stroke-width="1.5"/>`;
		$( 'route-graph' ).innerHTML = svg;

	}

	function rebuild() { // 땅 높낮이를 켜고 끌 때마다 다시 붙인다

		const points = [], colors = [], palette = KINDS.map( ( [ , c ] ) => new THREE.Color( c ) );
		for ( let i = 1; i < samples.length; i ++ ) {

			const a = samples[ i - 1 ], b = samples[ i ], c = palette[ b.kind ];
			if ( a.x === b.x && a.z === b.z ) continue;
			points.push( a.x, groundAt( a.x, a.z ) + LIFT, a.z, b.x, groundAt( b.x, b.z ) + LIFT, b.z );
			colors.push( c.r, c.g, c.b, c.r, c.g, c.b );

		}

		for ( const line of lines ) {

			line.geometry.dispose();
			line.geometry = new LineSegmentsGeometry();
			line.geometry.setPositions( points );
			line.geometry.setColors( colors );

		}

		for ( const { sprite } of spots ) sprite.position.y = groundAt( sprite.position.x, sprite.position.z ) + LIFT;
		buildPath();
		drawGraph();
		setPosition( position );

	}

	function setPosition( d ) {

		position = Math.min( total, Math.max( 0, d ) );
		const i = Math.max( 1, indexAt( position ) ), a = samples[ i - 1 ], b = samples[ i ], t = b.d > a.d ? ( position - a.d ) / ( b.d - a.d ) : 1;
		const x = a.x + ( b.x - a.x ) * t, z = a.z + ( b.z - a.z ) * t;
		rider.position.set( x, groundAt( x, z ) + LIFT, z );
		slider.value = position;
		const level = levels[ i ];
		$( 'route-now' ).textContent = `${ ( position / 1000 ).toFixed( 2 ) }km · 약 ${ Math.round( b.time / 60 ) }분 · ` + ( $( 'route-flat' ).hidden ? `해발 약 ${ Math.round( level ) }m · ` : '' ) + KINDS[ b.kind ][ 0 ];
		slider.setAttribute( 'aria-valuetext', $( 'route-now' ).textContent );
		const cursor = document.getElementById( 'route-cursor' );
		if ( cursor ) for ( const name of [ 'x1', 'x2' ] ) cursor.setAttribute( name, position / total * 300 );

	}

	// ---- 타고 가는 시점 ----

	let riding = false, yaw = 0, turn = 0, tilt = 0, blend = 1, loadedX = 0, loadedZ = 0, drag = null;
	const from = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }, eye = new THREE.Vector3(), facing = new THREE.Quaternion(), euler = new THREE.Euler( 0, 0, 0, 'YXZ' );
	const lens = { fov: camera.fov, near: camera.near };

	function average( d, reach ) { // 꺾이는 곳을 둥글게 돌도록 앞뒤 점을 평균한다

		let x = 0, z = 0, y = 0, n = 0;
		for ( let i = indexAt( Math.max( 0, d - reach ) ); i < samples.length && samples[ i ].d <= d + reach; i ++ ) { x += samples[ i ].x; z += samples[ i ].z; y += groundAt( samples[ i ].x, samples[ i ].z ); n ++; }
		return n ? { x: x / n, y: y / n, z: z / n } : { x: rider.position.x, y: rider.position.y - LIFT, z: rider.position.z };

	}

	function ride( delta, snap = false ) {

		const here = average( position, 8 ), ahead = average( Math.min( total, position + 28 ), 8 ), behind = average( Math.max( 0, position - 6 ), 6 );
		const goal = Math.atan2( behind.x - ahead.x, behind.z - ahead.z );
		const difference = Math.atan2( Math.sin( goal - yaw ), Math.cos( goal - yaw ) );
		yaw += snap ? difference : difference * ( 1 - Math.exp( - 3 * delta ) );
		if ( ! drag && playing ) { const ease = Math.exp( - 1.2 * delta ); turn *= ease; tilt *= ease; } // 둘러본 뒤 다시 앞을 본다

		eye.set( here.x, Math.max( here.y, surfaceAt( here.x, here.z ) ) + EYE, here.z );
		facing.setFromEuler( euler.set( - 0.07 + tilt, yaw + turn, 0 ) );
		blend = Math.min( 1, blend + delta / 1.8 );
		const t = blend * blend * ( 3 - 2 * blend );
		camera.position.lerpVectors( from.position, eye, t );
		camera.quaternion.slerpQuaternions( from.quaternion, facing, t );
		$( 'handlebar' ).style.transform = `translateX(-50%) rotate(${ THREE.MathUtils.clamp( - difference * 25, - 9, 9 ).toFixed( 1 ) }deg)`;

		controls.target.set( here.x - Math.sin( yaw ) * 400, 0, here.z - Math.cos( yaw ) * 400 ); // 앞쪽 건물을 먼저 불러온다
		if ( Math.hypot( controls.target.x - loadedX, controls.target.z - loadedZ ) > 150 ) { loadedX = controls.target.x; loadedZ = controls.target.z; refresh(); }

	}

	function setRiding( value ) {

		if ( riding === value ) return;
		riding = value;
		controls.enabled = ! value;
		document.body.classList.toggle( 'riding', value );
		$( 'route-view' ).textContent = value ? '위에서 보기' : '타고 가는 시점';
		camera.fov = value ? 68 : lens.fov;
		camera.near = value ? 1 : lens.near;
		camera.updateProjectionMatrix();
		path.visible = value;
		rider.visible = ! value;
		for ( const line of lines ) line.visible = ! value;
		turn = tilt = 0;
		drag = null;
		$( 'route-speed' ).value = value ? '6' : '20';
		if ( value ) {

			from.position.copy( camera.position );
			from.quaternion.copy( camera.quaternion );
			blend = 0;
			loadedX = Infinity;
			ride( 0, true );

		} else look( rider.position.x, rider.position.z, new THREE.Vector3( 180 * Math.sin( yaw ), 420, 180 * Math.cos( yaw ) + 380 ) );

	}

	controls.domElement.addEventListener( 'pointerdown', ( e ) => { if ( riding && e.isPrimary ) drag = [ e.clientX, e.clientY ]; } );
	addEventListener( 'pointermove', ( e ) => {

		if ( ! drag || ! e.isPrimary ) return;
		turn += ( e.clientX - drag[ 0 ] ) * 0.004;
		tilt = THREE.MathUtils.clamp( tilt + ( e.clientY - drag[ 1 ] ) * 0.003, - 0.7, 0.9 );
		drag = [ e.clientX, e.clientY ];

	} );
	for ( const type of [ 'pointerup', 'pointercancel' ] ) addEventListener( type, ( e ) => { if ( e.isPrimary ) drag = null; } );

	function follow() { // 보던 각도와 거리를 지키며 자전거를 따라간다

		const dx = rider.position.x - controls.target.x, dz = rider.position.z - controls.target.z;
		controls.target.x += dx;
		controls.target.z += dz;
		camera.position.x += dx;
		camera.position.z += dz;

	}

	function look( x, z, offset ) {

		controls.target.set( x, groundAt( x, z ), z );
		camera.position.copy( controls.target ).add( offset );
		controls.update();
		refresh();

	}

	function overview() {

		const xs = samples.map( ( s ) => s.x ), zs = samples.map( ( s ) => s.z ), narrow = innerWidth < 700;
		const x = ( Math.min( ...xs ) + Math.max( ...xs ) ) / 2, z = ( Math.min( ...zs ) + Math.max( ...zs ) ) / 2;
		// 안내 창에 가리지 않게 PC에서는 왼쪽, 휴대폰에서는 위쪽에 경로를 둔다.
		look( x + ( narrow ? 0 : 250 ), z + ( narrow ? 1250 : 150 ), new THREE.Vector3( 0, 3300, 1900 ).multiplyScalar( narrow ? 1.55 : 1 ) );

	}

	function setPlaying( value ) {

		playing = value;
		countdown = 0;
		$( 'route-play' ).textContent = playing ? '❚❚ 멈춤' : '▶ 달리기';

	}

	const usual = { near: scene.fog.near, far: scene.fog.far, distance: controls.maxDistance };

	function open( value ) {

		controls.maxDistance = value ? 6500 : usual.distance; // 경로 전체가 보이게 더 멀리 볼 수 있게 한다
		Object.assign( scene.fog, { near: usual.near, far: usual.far } );
		group.visible = value;
		$( 'route' ).hidden = ! value;
		$( 'route-toggle' ).setAttribute( 'aria-pressed', value );
		setPlaying( false );
		if ( ! value ) setRiding( false );
		if ( value ) { position = 0; rebuild(); overview(); countdown = 2.5; } // 전체를 잠깐 보여준 뒤 출발한다

	}

	$( 'route-toggle' ).addEventListener( 'click', () => open( ! group.visible ) );
	$( 'route-close' ).addEventListener( 'click', () => open( false ) );
	$( 'route-all' ).addEventListener( 'click', () => { setPlaying( false ); setRiding( false ); overview(); } );
	$( 'route-view' ).addEventListener( 'click', () => { countdown = 0; setRiding( ! riding ); } );
	function togglePlay() {

		if ( ! playing ) {

			if ( position >= total ) { setPosition( 0 ); if ( riding ) ride( 0, true ); }
			if ( ! riding && camera.position.distanceTo( controls.target ) > 1500 ) look( rider.position.x, rider.position.z, new THREE.Vector3( - 180, 420, 560 ) );

		}

		setPlaying( ! playing );

	}

	$( 'route-play' ).addEventListener( 'click', togglePlay );
	slider.addEventListener( 'input', () => { setPlaying( false ); setPosition( Number( slider.value ) ); if ( riding ) ride( 0, true ); else follow(); } );
	$( 'places' ).addEventListener( 'change', () => { countdown = 0; if ( riding ) { const { value } = $( 'places' ); setPlaying( false ); setRiding( false ); $( 'places' ).value = value; $( 'places' ).dispatchEvent( new Event( 'change' ) ); } } );
	$( 'route-toggle' ).disabled = false;
	if ( new URLSearchParams( location.search ).get( 'route' ) === 'bike' ) open( true );

	return {

		rebuild: () => { if ( group.visible ) rebuild(); },
		// 타고 가는 시점이면 true를 돌려주고, 그때는 카메라를 여기서 움직인다.
		update( delta ) {

			if ( ! group.visible ) return false;
			const distance = camera.position.distanceTo( controls.target ); // 멀리서 볼수록 안개를 뒤로 물린다
			scene.fog.near = Math.max( usual.near, distance * 1.15 );
			scene.fog.far = Math.max( usual.far, distance * 1.15 + 2800 );
			for ( const { sprite, near } of spots ) if ( near ) sprite.visible = camera.position.distanceTo( sprite.position ) < ( riding ? 250 : 1000 );
			if ( countdown > 0 && ( countdown -= Math.min( delta, 0.1 ) ) <= 0 ) { setRiding( true ); togglePlay(); }
			const step = Math.min( delta, 0.1 );
			if ( playing && ( blend >= 1 || ! riding ) ) advance( step );
			if ( riding ) ride( step );
			return riding;

		}

	};

	function advance( delta ) {

		if ( pause > 0 ) { pause -= delta; return; }
		const before = position;
		setPosition( position + ( samples[ indexAt( position ) ].kind === 2 ? WALK : RIDE ) * Number( $( 'route-speed' ).value ) * delta );
		if ( ! riding ) follow();
		if ( before < island && position >= island ) pause = 1.5; // 세빛섬에서 잠깐 쉰다
		if ( position >= total ) setPlaying( false );

	}

}
