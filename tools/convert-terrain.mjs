// 서울시 등고선·표고점(1:5,000, 2023) → 20m 격자 땅 높이 data/terrain.bin
// 사용법: node tools/convert-terrain.mjs <N3L_F001, N3P_F002 폴더> <terrarium PNG 폴더({z}_{x}_{y}.png)> <water.json 폴더> data/terrain.bin
//
// 리틀 엔디언 32비트 정수 5개 [서쪽 x, 남쪽 y, 간격(m), 가로 수, 세로 수] 뒤에 16비트 정수 높이(0.1m)를 남서쪽부터 동쪽으로, 다시 북쪽으로 적는다.
// 등고선과 표고점 사이는 매끄럽게 이어 채운다. 자료가 없는 서울 밖은 AWS Terrain Tiles로 채운다.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { toPlane, toLatLng } from '../js/epsg5186.js';

const [ , , CONTOUR, TERRARIUM, OSM, OUT ] = process.argv;
if ( ! OUT ) throw new Error( '등고선, terrarium, OSM 폴더와 출력 파일이 필요합니다.' );

const X0 = 176000, Y0 = 533000, STEP = 20, W = 2351, H = 1851; // 223000, 570000까지
const D = Math.PI / 180;

// 원본 좌표계: Bessel 타원체의 옛 중부원점(EPSG:5174). 7변수로 세계측지계로 옮긴다.
function fromOld( x, y ) {

	const a = 6377397.155, f = 1 / 299.1528128, e2 = f * ( 2 - f ), ep2 = e2 / ( 1 - e2 ), lat0 = 38 * D, lon0 = 127.0028902777778 * D;
	const arc = ( p ) => a * ( ( 1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256 ) * p - ( 3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024 ) * Math.sin( 2 * p ) + ( 15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024 ) * Math.sin( 4 * p ) - 35 * e2 ** 3 / 3072 * Math.sin( 6 * p ) );
	const target = arc( lat0 ) + y - 500000;
	let p = lat0;
	for ( let i = 0; i < 6; i ++ ) p += ( target - arc( p ) ) / ( a * ( 1 - e2 ) / ( 1 - e2 * Math.sin( p ) ** 2 ) ** 1.5 );
	const s = Math.sin( p ), t = Math.tan( p ), c = ep2 * Math.cos( p ) ** 2, n = a / Math.sqrt( 1 - e2 * s * s ), r = a * ( 1 - e2 ) / ( 1 - e2 * s * s ) ** 1.5, d = ( x - 200000 ) / n;
	const lat = p - n * t / r * ( d ** 2 / 2 - ( 5 + 3 * t * t + 10 * c - 4 * c * c - 9 * ep2 ) * d ** 4 / 24 );
	const lon = lon0 + ( d - ( 1 + 2 * t * t + c ) * d ** 3 / 6 ) / Math.cos( p );

	const N = a / Math.sqrt( 1 - e2 * Math.sin( lat ) ** 2 );
	const X = N * Math.cos( lat ) * Math.cos( lon ), Y = N * Math.cos( lat ) * Math.sin( lon ), Z = N * ( 1 - e2 ) * Math.sin( lat );
	const k = 1 + 6.43e-6, sec = D / 3600, rx = 1.16 * sec, ry = - 2.31 * sec, rz = - 1.63 * sec;
	const X2 = - 115.8 + k * ( X - rz * Y + ry * Z ), Y2 = 474.99 + k * ( rz * X + Y - rx * Z ), Z2 = 674.11 + k * ( - ry * X + rx * Y + Z );
	const A = 6378137, F = 1 / 298.257222101, E2 = F * ( 2 - F ), q = Math.hypot( X2, Y2 );
	let v = Math.atan2( Z2, q * ( 1 - E2 ) );
	for ( let i = 0; i < 5; i ++ ) v = Math.atan2( Z2 + E2 * A / Math.sqrt( 1 - E2 * Math.sin( v ) ** 2 ) * Math.sin( v ), q );
	return toPlane( v / D, Math.atan2( Y2, X2 ) / D );

}

function readShapes( name, field ) { // 점과 선만 읽는다

	const shp = fs.readFileSync( path.join( CONTOUR, name + '.shp' ) ), dbf = fs.readFileSync( path.join( CONTOUR, name + '.dbf' ) );
	const head = dbf.readUInt16LE( 8 ), size = dbf.readUInt16LE( 10 );
	let at = 1, width = 0;
	for ( let i = 32; dbf[ i ] !== 13; i += 32 ) { width = dbf[ i + 16 ]; if ( dbf.toString( 'latin1', i, i + 11 ).split( '\0' )[ 0 ] === field ) break; at += width; }
	const shapes = [];
	for ( let p = 100, row = 0; p < shp.length; row ++ ) {

		const length = shp.readInt32BE( p + 4 ) * 2;
		p += 8;
		const type = shp.readInt32LE( p ), value = Number( dbf.toString( 'latin1', head + row * size + at, head + row * size + at + width ) );
		const point = ( o ) => [ shp.readDoubleLE( o ), shp.readDoubleLE( o + 8 ) ];
		if ( type % 10 === 1 ) shapes.push( { value, parts: [ [ point( p + 4 ) ] ] } );
		else if ( type % 10 === 3 ) {

			const n = shp.readInt32LE( p + 36 ), total = shp.readInt32LE( p + 40 ), first = p + 44 + n * 4;
			const starts = [ ...Array.from( { length: n }, ( _, i ) => shp.readInt32LE( p + 44 + i * 4 ) ), total ];
			shapes.push( { value, parts: starts.slice( 0, - 1 ).map( ( from, i ) => Array.from( { length: starts[ i + 1 ] - from }, ( _, j ) => point( first + ( from + j ) * 16 ) ) ) } );

		}

		p += length;

	}

	return shapes;

}

const sum = new Float64Array( W * H ), weight = new Float32Array( W * H );
function sample( x, y, value, w ) {

	const i = Math.round( ( x - X0 ) / STEP ), j = Math.round( ( y - Y0 ) / STEP );
	if ( i < 0 || j < 0 || i >= W || j >= H ) return;
	sum[ j * W + i ] += value * w;
	weight[ j * W + i ] += w;

}

for ( const { value, parts } of readShapes( 'N3L_F001', 'CONT' ) ) for ( const part of parts ) {

	let last = null;
	for ( const [ x, y ] of part ) {

		if ( last && Math.hypot( x - last.x, y - last.y ) < 4 ) continue;
		const [ u, v ] = fromOld( x, y ), steps = last ? Math.max( 1, Math.ceil( Math.hypot( u - last.u, v - last.v ) / 8 ) ) : 1;
		for ( let s = 1; s <= steps; s ++ ) sample( last ? last.u + ( u - last.u ) * s / steps : u, last ? last.v + ( v - last.v ) * s / steps : v, value, 1 );
		last = { x, y, u, v };

	}

}

const spots = readShapes( 'N3P_F002', 'NUME' ).map( ( { value, parts } ) => [ ...fromOld( ...parts[ 0 ][ 0 ] ), value ] );
const holdout = process.argv[ 6 ] === 'holdout'; // 표고점 10%를 빼고 만들어 오차를 잰다
const used = spots.filter( ( _, i ) => ! holdout || i % 10 );

// 둘레 200m에서 가장 높은 표고점은 봉우리로 보고, 같은 칸의 등고선과 섞여 낮아지지 않게 한다.
const cells200 = new Map(), cellOf = ( x, y ) => Math.floor( x / 200 ) + '_' + Math.floor( y / 200 );
for ( const spot of used ) { const key = cellOf( spot[ 0 ], spot[ 1 ] ); if ( ! cells200.has( key ) ) cells200.set( key, [] ); cells200.get( key ).push( spot ); }
for ( const [ x, y, value ] of used ) {

	let peak = value > 50;
	for ( let a = - 200; peak && a <= 200; a += 200 ) for ( let b = - 200; b <= 200; b += 200 )
		if ( cells200.get( cellOf( x + a, y + b ) )?.some( ( o ) => o[ 2 ] > value && Math.hypot( o[ 0 ] - x, o[ 1 ] - y ) < 200 ) ) peak = false;
	sample( x, y, value, peak ? 1000 : 4 );

}

// ---- 서울 밖 ----

function decodePng( file ) {

	const chunks = [];
	let p = 8, w, h, type;
	while ( p < file.length ) {

		const n = file.readUInt32BE( p ), name = file.toString( 'latin1', p + 4, p + 8 ), body = file.subarray( p + 8, p + 8 + n );
		if ( name === 'IHDR' ) { w = body.readUInt32BE( 0 ); h = body.readUInt32BE( 4 ); type = body[ 9 ]; }
		if ( name === 'IDAT' ) chunks.push( body );
		p += n + 12;

	}

	const raw = zlib.inflateSync( Buffer.concat( chunks ) ), k = type === 6 ? 4 : 3, row = w * k, out = Buffer.alloc( row * h );
	for ( let y = 0; y < h; y ++ ) for ( let i = 0, filter = raw[ y * ( row + 1 ) ]; i < row; i ++ ) {

		const a = i >= k ? out[ y * row + i - k ] : 0, b = y ? out[ ( y - 1 ) * row + i ] : 0, c = i >= k && y ? out[ ( y - 1 ) * row + i - k ] : 0;
		const g = a + b - c, da = Math.abs( g - a ), db = Math.abs( g - b ), dc = Math.abs( g - c );
		out[ y * row + i ] = raw[ y * ( row + 1 ) + 1 + i ] + [ 0, a, b, ( a + b ) >> 1, da <= db && da <= dc ? a : db <= dc ? b : c ][ filter ];

	}

	return { w, k, out };

}

const images = new Map();
const ZOOM = Number( fs.readdirSync( TERRARIUM ).find( ( f ) => f.endsWith( '.png' ) ).split( '_' )[ 0 ] );
function outside( x, y ) {

	const [ lat, lon ] = toLatLng( x, y ), size = 256 * 2 ** ZOOM;
	const px = Math.floor( ( lon + 180 ) / 360 * size ), py = Math.floor( ( 1 - Math.asinh( Math.tan( lat * D ) ) / Math.PI ) / 2 * size );
	const file = path.join( TERRARIUM, `${ ZOOM }_${ px >> 8 }_${ py >> 8 }.png` );
	if ( ! images.has( file ) ) images.set( file, fs.existsSync( file ) ? decodePng( fs.readFileSync( file ) ) : null );
	const image = images.get( file );
	if ( ! image ) return NaN;
	const o = ( ( py & 255 ) * image.w + ( px & 255 ) ) * image.k;
	return image.out[ o ] * 256 + image.out[ o + 1 ] + image.out[ o + 2 ] / 256 - 32768;

}

// 가장 가까운 공식 자료까지의 거리(칸 수)를 두 번 훑어 구한다.
const far = new Float32Array( W * H ).fill( 1e6 );
for ( let i = 0; i < far.length; i ++ ) if ( weight[ i ] ) far[ i ] = 0;
for ( let j = 0; j < H; j ++ ) for ( let i = 0; i < W; i ++ ) { const c = j * W + i; if ( i ) far[ c ] = Math.min( far[ c ], far[ c - 1 ] + 1 ); if ( j ) far[ c ] = Math.min( far[ c ], far[ c - W ] + 1 ); }
for ( let j = H - 1; j >= 0; j -- ) for ( let i = W - 1; i >= 0; i -- ) { const c = j * W + i; if ( i < W - 1 ) far[ c ] = Math.min( far[ c ], far[ c + 1 ] + 1 ); if ( j < H - 1 ) far[ c ] = Math.min( far[ c ], far[ c + W ] + 1 ); }

// 격자 가장자리에서 공식 자료가 없는 칸(100m 이상)으로만 이어지는 곳이 서울 밖이다. 서울 안의 평평한 빈칸은 등고선 사이를 이어 채운다.
const GAP = 100 / STEP, beyond = new Uint8Array( W * H ), queue = [];
const visit = ( c ) => { if ( ! beyond[ c ] && far[ c ] >= GAP ) { beyond[ c ] = 1; queue.push( c ); } };
for ( let i = 0; i < W; i ++ ) { visit( i ); visit( ( H - 1 ) * W + i ); }
for ( let j = 0; j < H; j ++ ) { visit( j * W ); visit( j * W + W - 1 ); }
while ( queue.length ) { const c = queue.pop(), i = c % W; if ( i ) visit( c - 1 ); if ( i < W - 1 ) visit( c + 1 ); if ( c >= W ) visit( c - W ); if ( c < W * ( H - 1 ) ) visit( c + W ); }

let filled = 0;
const official = Uint8Array.from( weight, ( w ) => w > 0 );
for ( let j = 0; j < H; j += 2 ) for ( let i = 0; i < W; i += 2 ) {

	const c = j * W + i;
	if ( ! beyond[ c ] ) continue;
	const value = outside( X0 + i * STEP, Y0 + j * STEP );
	if ( Number.isNaN( value ) || ( value <= 60 && far[ c ] * STEP < 1200 ) ) continue; // 평지 값은 건물 때문에 거칠어 멀리서만 쓴다
	sum[ c ] = Math.max( 0, value );
	weight[ c ] = 1;
	filled ++;

}

// ---- 사이 채우기: 거친 격자에서 고운 격자로 내려오며 이웃 평균에 맞춘다 ----

function solve( w, h, total, count ) {

	const known = Uint8Array.from( count, ( v ) => v > 0 ), value = Float32Array.from( total, ( v, i ) => known[ i ] ? v / count[ i ] : 0 );
	if ( Math.min( w, h ) > 8 ) {

		const w2 = ( w + 1 ) >> 1, h2 = ( h + 1 ) >> 1, t2 = new Float64Array( w2 * h2 ), c2 = new Float32Array( w2 * h2 );
		for ( let j = 0; j < h; j ++ ) for ( let i = 0; i < w; i ++ ) if ( known[ j * w + i ] ) { const c = ( j >> 1 ) * w2 + ( i >> 1 ); t2[ c ] += value[ j * w + i ]; c2[ c ] ++; }
		const coarse = solve( w2, h2, t2, c2 );
		for ( let j = 0; j < h; j ++ ) for ( let i = 0; i < w; i ++ ) if ( ! known[ j * w + i ] ) value[ j * w + i ] = coarse[ ( j >> 1 ) * w2 + ( i >> 1 ) ];

	}

	for ( let round = 0; round < 120; round ++ ) for ( let color = 0; color < 2; color ++ ) for ( let j = 0; j < h; j ++ ) for ( let i = ( j + color ) & 1; i < w; i += 2 ) {

		const c = j * w + i;
		if ( known[ c ] ) continue;
		const average = ( value[ i ? c - 1 : c + 1 ] + value[ i < w - 1 ? c + 1 : c - 1 ] + value[ j ? c - w : c + w ] + value[ j < h - 1 ? c + w : c - w ] ) / 4;
		value[ c ] += ( average - value[ c ] ) * 1.6;

	}

	return value;

}

const height = solve( W, H, sum, weight );

// ---- 물은 평평하게 ----

const same = ( a, b ) => a.lat === b.lat && a.lon === b.lon;
function rings( ways ) {

	const left = ways.filter( ( w ) => w?.length > 1 ).map( ( w ) => [ ...w ] ), out = [];
	while ( left.length ) {

		const ring = left.pop();
		while ( ! same( ring[ 0 ], ring.at( - 1 ) ) ) {

			const end = ring.at( - 1 ), i = left.findIndex( ( w ) => same( w[ 0 ], end ) || same( w.at( - 1 ), end ) );
			if ( i < 0 ) break;
			const [ next ] = left.splice( i, 1 );
			if ( ! same( next[ 0 ], end ) ) next.reverse();
			ring.push( ...next.slice( 1 ) );

		}

		if ( same( ring[ 0 ], ring.at( - 1 ) ) ) out.push( ring.map( ( { lat, lon } ) => toPlane( lat, lon ) ) );

	}

	return out;

}

let lakes = 0;
for ( const element of JSON.parse( fs.readFileSync( path.join( OSM, 'water.json' ), 'utf8' ) ).elements ) {

	const all = rings( ( element.members ?? [ { geometry: element.geometry } ] ).map( ( m ) => m.geometry ) );
	const cells = [];
	if ( ! all.length ) continue;
	const ys = all.flat().map( ( p ) => p[ 1 ] );
	for ( let j = Math.max( 0, Math.ceil( ( ys.reduce( ( a, b ) => Math.min( a, b ) ) - Y0 ) / STEP ) ); j < H && Y0 + j * STEP <= ys.reduce( ( a, b ) => Math.max( a, b ) ); j ++ ) {

		const y = Y0 + j * STEP, cross = [];
		for ( const ring of all ) for ( let k = 1; k < ring.length; k ++ ) { const [ xa, ya ] = ring[ k - 1 ], [ xb, yb ] = ring[ k ]; if ( ( ya > y ) !== ( yb > y ) ) cross.push( xa + ( xb - xa ) * ( y - ya ) / ( yb - ya ) ); }
		cross.sort( ( a, b ) => a - b );
		for ( let k = 0; k + 1 < cross.length; k += 2 ) for ( let i = Math.max( 0, Math.ceil( ( cross[ k ] - X0 ) / STEP ) ); i < W && X0 + i * STEP <= cross[ k + 1 ]; i ++ ) cells.push( j * W + i );

	}

	if ( cells.length < 10 ) continue;
	const levels = cells.map( ( c ) => height[ c ] ).sort( ( a, b ) => a - b ), low = levels[ Math.floor( levels.length * 0.1 ) ];
	if ( levels[ Math.floor( levels.length * 0.9 ) ] - low > 10 ) {

		if ( cells.length < 5000 ) continue; // 비탈을 따라 흐르는 하천은 그대로 둔다

		// 한강처럼 큰 강은 500m 칸마다 둘레(약 1.5km)의 낮은 쪽 높이를 수면으로 보고 부드럽게 잇는다.
		const B = 25, bw = Math.ceil( W / B ) + 1, blocks = new Map();
		for ( const c of cells ) {

			const bi = Math.floor( ( c % W ) / B ), bj = Math.floor( c / W / B );
			for ( let v = - 1; v <= 1; v ++ ) for ( let u = - 1; u <= 1; u ++ ) {

				const b = ( bj + v ) * bw + bi + u;
				if ( ! blocks.has( b ) ) blocks.set( b, [] );
				blocks.get( b ).push( height[ c ] );

			}

		}

		const surface = new Map( [ ...blocks ].map( ( [ b, list ] ) => [ b, list.sort( ( m, n ) => m - n )[ Math.floor( list.length * 0.05 ) ] ] ) );
		for ( const c of cells ) {

			const u = ( c % W ) / B - 0.5, v = Math.floor( c / W ) / B - 0.5, i = Math.floor( u ), j = Math.floor( v );
			let total = 0, weights = 0;
			for ( const [ di, dj ] of [ [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ 1, 1 ] ] ) {

				const level = surface.get( ( j + dj ) * bw + i + di );
				if ( level === undefined ) continue;
				const w = ( di ? u - i : 1 - u + i ) * ( dj ? v - j : 1 - v + j );
				total += level * w;
				weights += w;

			}

			if ( weights ) height[ c ] = Math.min( height[ c ], total / weights );

		}

		lakes ++;
		continue;

	}

	for ( const c of cells ) height[ c ] = Math.min( height[ c ], low );
	lakes ++;

}

fs.writeFileSync( OUT, Buffer.concat( [ Buffer.from( Int32Array.from( [ X0, Y0, STEP, W, H ] ).buffer ), Buffer.from( Int16Array.from( height, ( v ) => Math.round( v * 10 ) ).buffer ) ] ) );
console.log( { official: official.reduce( ( a, b ) => a + b ), outside: filled, lakes, MB: ( fs.statSync( OUT ).size / 1e6 ).toFixed( 1 ) } );

// 확인용: 표고점과 격자의 차이, 그리고 위치를 옮겼을 때 서울 밖 자료와의 차이
const at = ( x, y ) => { const i = Math.floor( ( x - X0 ) / STEP ), j = Math.floor( ( y - Y0 ) / STEP ), u = ( x - X0 ) / STEP - i, v = ( y - Y0 ) / STEP - j, c = j * W + i; return ( height[ c ] * ( 1 - u ) + height[ c + 1 ] * u ) * ( 1 - v ) + ( height[ c + W ] * ( 1 - u ) + height[ c + W + 1 ] * u ) * v; };
const errors = spots.filter( ( _, i ) => ! holdout || i % 10 === 0 ).map( ( [ x, y, v ] ) => Math.abs( at( x, y ) - v ) ).sort( ( a, b ) => a - b );
console.log( '표고점과의 차이(m) 중앙', errors[ errors.length >> 1 ].toFixed( 2 ), '90%', errors[ Math.floor( errors.length * 0.9 ) ].toFixed( 2 ), '99%', errors[ Math.floor( errors.length * 0.99 ) ].toFixed( 2 ) );
if ( process.argv[ 6 ] === 'check' ) {

	const high = spots.filter( ( s ) => s[ 2 ] > 100 );
	for ( const dy of [ - 60, - 30, 0, 30, 60 ] ) console.log( '남북 이동', dy, [ - 60, - 30, 0, 30, 60 ].map( ( dx ) => { const e = high.map( ( [ x, y, v ] ) => outside( x + dx, y + dy ) - v ), m = e.reduce( ( a, b ) => a + b ) / e.length; return Math.sqrt( e.reduce( ( a, b ) => a + ( b - m ) ** 2, 0 ) / e.length ).toFixed( 1 ); } ).join( ' ' ) );
	for ( const [ name, lat, lon, real ] of [ [ '남산', 37.5512, 126.9882, 270 ], [ '인왕산', 37.5849, 126.9579, 338 ], [ '관악산', 37.4450, 126.9637, 632 ], [ '백운대', 37.6587, 126.9779, 836 ], [ '아차산', 37.5716, 127.1036, 295 ] ] ) { const [ x, y ] = toPlane( lat, lon ); let m = 0; for ( let a = - 200; a <= 200; a += 20 ) for ( let b = - 200; b <= 200; b += 20 ) m = Math.max( m, at( x + a, y + b ) ); console.log( name, real, '→', m.toFixed( 0 ) ); }
	for ( const [ name, lat, lon ] of [ [ '한강', 37.5190, 126.9560 ], [ '여의도', 37.523, 126.927 ], [ '강남역', 37.4979, 127.0276 ], [ '해방촌', 37.5440, 126.9860 ] ] ) console.log( name, at( ...toPlane( lat, lon ) ).toFixed( 1 ) );

}
