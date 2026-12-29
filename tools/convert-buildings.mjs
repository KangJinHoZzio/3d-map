// GIS건물통합정보(AL_D010) SHP/DBF → 웹용 1km 격자 타일
// 사용법: node tools/convert-buildings.mjs <확장자를 뺀 원본 경로> <출력 폴더>
//
// {x}_{y}.bin  (리틀 엔디언 16비트 값의 나열)
//   건물마다: 높이(0.1m), 높이 출처 + 4 × 외관 종류, 링 수, 링별 [점 수, (dx, dy)...]
//   dx, dy는 타일 남서쪽 모서리 기준 0.1m 단위(EPSG:5186). 바깥 링은 시계 방향, 구멍은 반시계 방향.
//   외관 종류 = 용도(0 모름, 1 단독주택, 2 공동주택, 3 상가·숙박, 4 업무·문화, 5 교육·의료·공공, 6 공장·창고) × 2 + 벽돌·블록·목조면 1
// {x}_{y}.json  건물 순서대로 [동, 지번, 건물명, 동 이름, 용도, 구조, 사용승인일, 연면적, 지상층, 지하층, 원본 높이, 보충 출처, 외곽선 출처, 참고]
//
// tools/height-corrections.json 은 원본에 빠진 고층 건물을 출처와 함께 보충한다.
//   at       그 좌표를 포함하는 원본 도형의 높이를 바꾼다. height가 null이면 높이를 지운다.
//   outline  원본에 외곽선이 없어 새 건물로 넣는다([위도, 경도] 목록).
//
// tools/rebuilt-complexes.json 은 원본에 옛 건물이 남아 있는 재건축 단지를 바꾼다(반포·잠원, 2026-12-29 조사).
//   clear      구역(area) 안에 중심이 있는 원본 건물을 뺀다. keep 자리의 건물은 남긴다.
//   buildings  새 건물. 형식은 위의 outline과 같다.
import fs from 'node:fs';
import path from 'node:path';
import { toPlane } from '../js/epsg5186.js';

const [ , , SRC, OUT ] = process.argv;
if ( ! SRC || ! OUT ) throw new Error( '원본 경로와 출력 폴더가 필요합니다.' );

const TILE = 1000;
const MIN_AREA = 2; // 이보다 작은 도형(㎡)은 외곽선 없이 위치만 나타내는 표시점이라 뺀다
const FLOOR_HEIGHT = 3.3; // 이 자료에서 1층당 높이의 중앙값은 3.25m
const SEOUL = { x0: 178000, y0: 535000, x1: 221000, y1: 568000 };
const SOURCE = { measured: 0, floors: 1, unknown: 2, supplied: 3 };

const shp = fs.readFileSync( SRC + '.shp' );
const dbf = fs.openSync( SRC + '.dbf', 'r' );

const head = Buffer.alloc( 32 );
fs.readSync( dbf, head, 0, 32, 0 );
const count = head.readUInt32LE( 4 ), headerLength = head.readUInt16LE( 8 ), recordLength = head.readUInt16LE( 10 );

const fieldBytes = Buffer.alloc( headerLength - 32 );
fs.readSync( dbf, fieldBytes, 0, fieldBytes.length, 32 );
const fields = {};
for ( let p = 0, offset = 1; fieldBytes[ p ] !== 13; p += 32 ) {

	const name = fieldBytes.toString( 'latin1', p, p + 11 ).split( '\0' )[ 0 ];
	fields[ name ] = [ offset, offset += fieldBytes[ p + 16 ] ];

}

const decoder = new TextDecoder( 'euc-kr' );
const CHUNK = 2000;
const chunk = Buffer.alloc( recordLength * CHUNK );
let chunkStart = - 1;

function reader( index ) {

	const start = index - index % CHUNK;
	if ( start !== chunkStart ) {

		fs.readSync( dbf, chunk, 0, chunk.length, headerLength + start * recordLength );
		chunkStart = start;

	}

	const base = ( index - start ) * recordLength;
	return ( name ) => decoder.decode( chunk.subarray( base + fields[ name ][ 0 ], base + fields[ name ][ 1 ] ) ).replaceAll( '\0', '' ).trim();

}

function resolveHeight( height, floors ) {

	if ( floors > 0 ) {

		// 층수와 크게 어긋나는 높이는 입력 오류로 보고 층수로 추정한다.
		const perFloor = height / floors;
		const plausible = height > 0 && perFloor >= 2 && ( perFloor <= 12 || height <= 40 );
		return plausible ? [ height, SOURCE.measured ] : [ floors * FLOOR_HEIGHT, SOURCE.floors ];

	}

	return height > 0 && height <= 100 ? [ height, SOURCE.measured ] : [ FLOOR_HEIGHT, SOURCE.unknown ];

}

function area( rings ) {

	let sum = 0;
	for ( let i = 1, n = rings[ 0 ], prev = n - 1, k = 0; k < n; prev = k ++ )
		sum += rings[ i + prev * 2 ] * rings[ i + k * 2 + 1 ] - rings[ i + k * 2 ] * rings[ i + prev * 2 + 1 ];
	return Math.abs( sum ) / 200; // 0.1m 단위 → ㎡

}

const load = ( name ) => JSON.parse( fs.readFileSync( new URL( name, import.meta.url ), 'utf8' ) );
const rebuilt = load( './rebuilt-complexes.json' );
const cleared = rebuilt.clear.map( ( c ) => ( { name: c.name, count: 0, ring: [ c.area.length, ...c.area.flatMap( ( p ) => toPlane( ...p ) ) ], keep: c.keep.map( ( p ) => toPlane( ...p ) ) } ) );
const corrections = [ ...load( './height-corrections.json' ), ...rebuilt.buildings ]
	.map( ( c ) => ( { ...c, point: c.at && toPlane( ...c.at ), used: 0 } ) );

function contains( rings, x, y ) {

	let inside = false;
	for ( let i = 1, n = rings[ 0 ], prev = n - 1, k = 0; k < n; prev = k ++ ) {

		const xa = rings[ i + k * 2 ], ya = rings[ i + k * 2 + 1 ], xb = rings[ i + prev * 2 ], yb = rings[ i + prev * 2 + 1 ];
		if ( ( ya > y ) !== ( yb > y ) && x < ( xb - xa ) * ( y - ya ) / ( yb - ya ) + xa ) inside = ! inside;

	}

	return inside;

}

function getTile( key ) {

	if ( ! tiles.has( key ) ) tiles.set( key, { shapes: [], info: [] } );
	return tiles.get( key );

}

const LOOKS = [ /^단독주택/, /^공동주택/, /근린생활|판매|숙박|위락|자동차/, /업무|문화|방송/, /교육|노유자|의료|종교|운동|수련|공공|교정|운수/, /공장|창고|위험물|분뇨|발전|동\.식물/ ];

function lookOf( use, structure ) {

	return ( LOOKS.findIndex( ( pattern ) => pattern.test( use ) ) + 1 ) * 2 + ( /벽돌|블록|조적|목|석구조/.test( structure ) ? 1 : 0 );

}

const tiles = new Map();
const seen = new Set();
const stats = { total: count, written: 0, outside: 0, duplicate: 0, broken: 0, markers: 0, cleared: 0, corrected: 0, measured: 0, floors: 0, unknown: 0, supplied: 0 };

for ( let offset = 100, index = 0; offset < shp.length; index ++ ) {

	const length = shp.readInt32BE( offset + 4 ) * 2, p = offset + 8;
	offset = p + length;

	const [ x0, y0, x1, y1 ] = [ 4, 12, 20, 28 ].map( ( o ) => shp.readDoubleLE( p + o ) );
	if ( ! ( x0 >= SEOUL.x0 && y0 >= SEOUL.y0 && x1 <= SEOUL.x1 && y1 <= SEOUL.y1 ) ) { stats.outside ++; continue; }

	const shape = shp.toString( 'latin1', p, p + length );
	if ( seen.has( shape ) ) { stats.duplicate ++; continue; }
	seen.add( shape );

	const tx = Math.floor( ( x0 + x1 ) / 2 / TILE ), ty = Math.floor( ( y0 + y1 ) / 2 / TILE );
	const partCount = shp.readInt32LE( p + 36 ), pointCount = shp.readInt32LE( p + 40 );
	const points = p + 44 + partCount * 4;
	const rings = [];

	for ( let i = 0; i < partCount; i ++ ) {

		const from = shp.readInt32LE( p + 44 + i * 4 );
		const to = i + 1 < partCount ? shp.readInt32LE( p + 48 + i * 4 ) : pointCount;
		const ring = [];

		for ( let j = from; j < to; j ++ ) {

			const x = Math.round( ( shp.readDoubleLE( points + j * 16 ) - tx * TILE ) * 10 );
			const y = Math.round( ( shp.readDoubleLE( points + j * 16 + 8 ) - ty * TILE ) * 10 );
			const n = ring.length;
			if ( n && ring[ n - 2 ] === x && ring[ n - 1 ] === y ) continue;
			ring.push( x, y );

		}

		// 시작점과 같은 마지막 점은 뺀다.
		if ( ring[ 0 ] === ring.at( - 2 ) && ring[ 1 ] === ring.at( - 1 ) ) ring.length -= 2;
		if ( ring.length >= 6 ) rings.push( ring.length / 2, ...ring );
		else if ( i === 0 ) break;

	}

	if ( rings.length === 0 ) { stats.broken ++; continue; }
	if ( area( rings ) < MIN_AREA ) { stats.markers ++; continue; }

	let mx = 0, my = 0; // 바깥 외곽선 점의 평균
	for ( let i = 0; i < rings[ 0 ]; i ++ ) { mx += rings[ 1 + i * 2 ]; my += rings[ 2 + i * 2 ]; }
	mx = tx * TILE + mx / rings[ 0 ] / 10;
	my = ty * TILE + my / rings[ 0 ] / 10;
	const zone = cleared.find( ( c ) => contains( c.ring, mx, my ) );
	if ( zone && ! zone.keep.some( ( k ) => Math.hypot( k[ 0 ] - mx, k[ 1 ] - my ) < 1 ) ) { zone.count ++; stats.cleared ++; continue; }

	let ringCount = 0;
	for ( let i = 0; i < rings.length; i += 1 + rings[ i ] * 2 ) ringCount ++;

	const get = reader( index );
	const rawHeight = Number( get( 'A16' ) ) || 0;
	let floors = Number( get( 'A26' ) ) || 0;
	let [ height, source ] = resolveHeight( rawHeight, floors );
	if ( rawHeight > 0 && source !== SOURCE.measured ) stats.corrected ++;

	const correction = corrections.find( ( { point: c } ) => c && c[ 0 ] >= x0 && c[ 0 ] <= x1 && c[ 1 ] >= y0 && c[ 1 ] <= y1
		&& contains( rings, ( c[ 0 ] - tx * TILE ) * 10, ( c[ 1 ] - ty * TILE ) * 10 ) );
	if ( correction ) {

		correction.used ++;
		[ height, source ] = correction.height ? [ correction.height, SOURCE.supplied ] : [ FLOOR_HEIGHT, SOURCE.unknown ];
		floors = correction.floors ?? 0;

	}

	stats[ Object.keys( SOURCE )[ source ] ] ++;
	stats.written ++;

	const key = tx + '_' + ty;
	const tile = getTile( key );
	tile.shapes.push( Math.round( height * 10 ), source + 4 * lookOf( get( 'A9' ), get( 'A11' ) ), ringCount, ...rings );
	const row = [
		get( 'A4' ).replace( '서울특별시 ', '' ), get( 'A5' ), get( 'A24' ), get( 'A25' ), get( 'A9' ), get( 'A11' ),
		get( 'A13' ), Math.round( Number( get( 'A14' ) ) || 0 ), floors, Number( get( 'A27' ) ) || 0, rawHeight
	];
	if ( correction ) {

		row[ 2 ] = correction.name;
		row[ 3 ] = '';
		row[ 6 ] ||= correction.completed ?? '';
		if ( ! correction.height ) row[ 7 ] = row[ 9 ] = 0; // 다른 건물의 속성이 붙어 있던 도형
		row.push( correction.source ?? '', '', correction.note ?? '' );

	}

	tile.info.push( row );

}

for ( const c of corrections.filter( ( c ) => c.outline ) ) {

	let points = c.outline.map( ( p ) => toPlane( ...p ) );
	const twice = points.reduce( ( sum, p, i ) => { const q = points[ ( i + 1 ) % points.length ]; return sum + p[ 0 ] * q[ 1 ] - q[ 0 ] * p[ 1 ]; }, 0 );
	if ( twice > 0 ) points = points.reverse(); // 바깥 링은 시계 방향

	const middle = ( axis ) => ( Math.min( ...points.map( ( p ) => p[ axis ] ) ) + Math.max( ...points.map( ( p ) => p[ axis ] ) ) ) / 2;
	const tx = Math.floor( middle( 0 ) / TILE ), ty = Math.floor( middle( 1 ) / TILE );
	const tile = getTile( tx + '_' + ty );
	tile.shapes.push( Math.round( c.height * 10 ), SOURCE.supplied + 4 * lookOf( c.use ?? '', c.structure ?? '' ), 1, points.length,
		...points.flatMap( ( [ x, y ] ) => [ Math.round( ( x - tx * TILE ) * 10 ), Math.round( ( y - ty * TILE ) * 10 ) ] ) );
	tile.info.push( [ c.dong, c.lot, c.name, '', c.use ?? '', c.structure ?? '', c.completed, 0, c.floors, c.basement ?? 0, 0, c.source, c.outlineSource, c.note ?? '' ] );
	c.used ++;
	stats.supplied ++;
	stats.written ++;

}

const unmatched = corrections.filter( ( c ) => c.used !== 1 );
if ( unmatched.length ) throw new Error( '보충 자료가 도형 하나와 맞지 않습니다: ' + unmatched.map( ( c ) => c.name + '(' + c.used + ')' ).join( ', ' ) );

for ( const c of cleared ) console.log( '철거 구역', c.name, c.count + '채' );

fs.mkdirSync( OUT, { recursive: true } );
const index = {};

for ( const [ key, { shapes, info } ] of tiles ) {

	const bytes = Buffer.alloc( shapes.length * 2 );
	shapes.forEach( ( value, i ) => bytes.writeInt16LE( value, i * 2 ) ); // 범위를 넘으면 오류가 난다
	fs.writeFileSync( path.join( OUT, key + '.bin' ), bytes );
	fs.writeFileSync( path.join( OUT, key + '.json' ), JSON.stringify( info ) );
	index[ key ] = info.length;

}

fs.writeFileSync( path.join( OUT, 'index.json' ), JSON.stringify( { version: Date.now().toString( 36 ), crs: 'EPSG:5186', tileSize: TILE, stats, tiles: index } ) );
console.log( stats, '타일', tiles.size );
