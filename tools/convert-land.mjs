// OpenStreetMap 도로·물·녹지(Overpass JSON) → data/land.bin
// 사용법: node tools/convert-land.mjs <water.json, green.json, road.json이 있는 폴더> data/land.bin data/terrain.bin
//
// 리틀 엔디언 32비트 정수의 나열. 좌표는 EPSG:5186에서 원점(200000, 550000)을 뺀 0.1m 단위(x = 동쪽, y = 북쪽).
//   면: 종류(0~9), 링 수, 링별 [점 수, (x, y)...]   첫 링이 바깥, 나머지는 구멍
//   길: 종류(10~19), 너비(0.1m), 점 수, (x, y)...
//   다리: 길 종류 + 10, 너비(0.1m), 점 수, (x, y, 해발 높이)...  실제 높이 자료가 없어 양 끝 땅 높이를 이어 어림한다.
import fs from 'node:fs';
import path from 'node:path';
import { toPlane } from '../js/epsg5186.js';

const [ , , SRC, OUT, TERRAIN ] = process.argv;
if ( ! TERRAIN ) throw new Error( '원본 폴더, 출력 파일, terrain.bin이 필요합니다.' );

const AREA = { forest: 0, farm: 1, park: 2, water: 3, pitch: 4, sand: 5 }; // 숫자 순서대로 겹쳐 그린다
const ROADS = [ // [종류, 양방향 기본 너비(m)] 뒤쪽이 위에 그려진다
	[ /^(residential|living_street|unclassified|pedestrian)/, 10, 6 ],
	[ /^(tertiary|secondary)/, 11, 13 ],
	[ /^(primary|trunk)/, 12, 22 ],
	[ /^motorway/, 13, 22 ]
];
const read = ( name ) => JSON.parse( fs.readFileSync( path.join( SRC, name + '.json' ), 'utf8' ) ).elements;
const plane = ( { lat, lon } ) => { const [ x, y ] = toPlane( lat, lon ); return [ x - 200000, y - 550000 ]; };
const stats = { polygons: 0, holes: 0, openRings: 0, roads: 0, tunnels: 0, points: 0 };

function simplify( points, tolerance ) { // Douglas–Peucker

	const keep = new Uint8Array( points.length ), stack = [ [ 0, points.length - 1 ] ];
	keep[ 0 ] = keep[ points.length - 1 ] = 1;
	while ( stack.length ) {

		const [ a, b ] = stack.pop(), [ ax, ay ] = points[ a ], dx = points[ b ][ 0 ] - ax, dy = points[ b ][ 1 ] - ay, length = Math.hypot( dx, dy );
		let far = tolerance, at = - 1;
		for ( let i = a + 1; i < b; i ++ ) {

			const px = points[ i ][ 0 ] - ax, py = points[ i ][ 1 ] - ay;
			const distance = length ? Math.abs( px * dy - py * dx ) / length : Math.hypot( px, py );
			if ( distance > far ) { far = distance; at = i; }

		}

		if ( at > 0 ) { keep[ at ] = 1; stack.push( [ a, at ], [ at, b ] ); }

	}

	return points.filter( ( _, i ) => keep[ i ] );

}

const same = ( a, b ) => a.lat === b.lat && a.lon === b.lon;

function joinRings( ways ) { // 여러 길로 나뉜 경계를 이어 고리로 만든다

	const left = ways.filter( ( w ) => w?.length > 1 ).map( ( w ) => [ ...w ] ), rings = [];
	while ( left.length ) {

		const ring = left.pop();
		while ( ! same( ring[ 0 ], ring.at( - 1 ) ) ) {

			const end = ring.at( - 1 ), i = left.findIndex( ( w ) => same( w[ 0 ], end ) || same( w.at( - 1 ), end ) );
			if ( i < 0 ) break;
			const [ next ] = left.splice( i, 1 );
			if ( ! same( next[ 0 ], end ) ) next.reverse();
			ring.push( ...next.slice( 1 ) );

		}

		if ( same( ring[ 0 ], ring.at( - 1 ) ) ) rings.push( ring ); else stats.openRings ++;

	}

	return rings;

}

function inside( [ x, y ], ring ) {

	let result = false;
	for ( let i = 0, j = ring.length - 1; i < ring.length; j = i ++ ) {

		const [ xi, yi ] = ring[ i ], [ xj, yj ] = ring[ j ];
		if ( ( yi > y ) !== ( yj > y ) && x < ( xj - xi ) * ( y - yi ) / ( yj - yi ) + xi ) result = ! result;

	}

	return result;

}

const areaOf = ( ring ) => Math.abs( ring.reduce( ( sum, [ x, y ], i ) => { const [ u, v ] = ring[ ( i + 1 ) % ring.length ]; return sum + x * v - u * y; }, 0 ) / 2 );
const toRing = ( geometry ) => simplify( geometry.map( plane ), 1 ).slice( 0, - 1 );
const polygons = [], roads = [];

function kindOf( tags ) {

	if ( tags.natural === 'water' || tags.waterway === 'riverbank' ) return AREA.water;
	if ( tags.leisure === 'pitch' ) return AREA.pitch;
	if ( tags.natural === 'sand' ) return AREA.sand;
	if ( tags.landuse === 'farmland' ) return AREA.farm;
	if ( tags.landuse === 'forest' || /^(wood|scrub)$/.test( tags.natural ) ) return AREA.forest;
	return AREA.park;

}

for ( const element of [ ...read( 'green' ), ...read( 'water' ) ] ) {

	const members = element.members ?? [ { role: 'outer', geometry: element.geometry } ];
	const outers = joinRings( members.filter( ( m ) => m.role !== 'inner' ).map( ( m ) => m.geometry ) ).map( toRing ).filter( ( r ) => r.length > 2 && areaOf( r ) > 40 );
	const inners = joinRings( members.filter( ( m ) => m.role === 'inner' ).map( ( m ) => m.geometry ) ).map( toRing ).filter( ( r ) => r.length > 2 && areaOf( r ) > 40 );
	for ( const outer of outers ) {

		const holes = inners.filter( ( r ) => inside( r[ 0 ], outer ) );
		polygons.push( { kind: kindOf( element.tags ?? {} ), rings: [ outer, ...holes ], area: areaOf( outer ) } );
		stats.polygons ++;
		stats.holes += holes.length;

	}

}

// ---- 땅 높이 ----

const terrain = fs.readFileSync( TERRAIN ), [ tx, ty, step, columns, rows ] = [ 0, 4, 8, 12, 16 ].map( ( o ) => terrain.readInt32LE( o ) );
function groundAt( [ x, y ] ) {

	const u = ( x + 200000 - tx ) / step, v = ( y + 550000 - ty ) / step;
	const i = Math.min( columns - 2, Math.max( 0, Math.floor( u ) ) ), j = Math.min( rows - 2, Math.max( 0, Math.floor( v ) ) );
	const at = ( a, b ) => terrain.readInt16LE( 20 + ( b * columns + a ) * 2 ) / 10, s = Math.min( 1, Math.max( 0, u - i ) ), t = Math.min( 1, Math.max( 0, v - j ) );
	return ( at( i, j ) * ( 1 - s ) + at( i + 1, j ) * s ) * ( 1 - t ) + ( at( i, j + 1 ) * ( 1 - s ) + at( i + 1, j + 1 ) * s ) * t;

}

const isBridge = ( tags ) => tags.bridge && tags.bridge !== 'no', nodeKey = ( { lat, lon } ) => lat + ',' + lon;
const groundNodes = new Set(), bridges = [];

for ( const { tags, geometry } of read( 'road' ) ) {

	if ( tags.tunnel && tags.tunnel !== 'no' ) { stats.tunnels ++; continue; }
	const [ , kind, standard ] = ROADS.find( ( [ pattern ] ) => pattern.test( tags.highway ) );
	const lanes = parseInt( tags.lanes ), link = tags.highway.endsWith( '_link' );
	const width = lanes ? lanes * 3.2 + 1 : link ? 6 : tags.oneway === 'yes' && kind > 10 ? standard / 2 : standard;
	const points = simplify( geometry.map( plane ), 0.6 );
	if ( isBridge( tags ) ) {

		bridges.push( { kind: kind + 10, width: Math.min( width, 45 ), points, ends: [ geometry[ 0 ], geometry.at( - 1 ) ].map( nodeKey ) } );
		continue;

	}

	geometry.forEach( ( node ) => groundNodes.add( nodeKey( node ) ) );
	roads.push( { kind, width: Math.min( width, 45 ), points } );
	stats.roads ++;

}

// 다리끼리 이어진 곳의 높이는 땅에 닿는 끝에서부터 거리에 따라 고르게 이어 구한다.
const nodes = new Map();
for ( const { points, ends } of bridges ) {

	const length = points.reduce( ( sum, p, i ) => i ? sum + Math.hypot( p[ 0 ] - points[ i - 1 ][ 0 ], p[ 1 ] - points[ i - 1 ][ 1 ] ) : 0, 0 ) || 1;
	ends.forEach( ( key, i ) => {

		if ( ! nodes.has( key ) ) nodes.set( key, { z: groundAt( i ? points.at( - 1 ) : points[ 0 ] ), links: [] } );
		nodes.get( key ).links.push( [ ends[ 1 - i ], 1 / length ] );

	} );

}

for ( let round = 0; round < 3000; round ++ ) for ( const [ key, node ] of nodes ) {

	if ( groundNodes.has( key ) || node.links.length < 2 ) continue;
	let total = 0, weight = 0;
	for ( const [ other, w ] of node.links ) { total += nodes.get( other ).z * w; weight += w; }
	node.z += ( total / weight - node.z ) * 1.5;

}

stats.bridges = bridges.length;
for ( const bridge of bridges ) {

	const { points, ends } = bridge, dense = [ [ ...points[ 0 ], 0 ] ];
	for ( let i = 1; i < points.length; i ++ ) {

		const [ ax, ay ] = points[ i - 1 ], [ bx, by ] = points[ i ], length = Math.hypot( bx - ax, by - ay ), n = Math.max( 1, Math.ceil( length / 20 ) ), from = dense.at( - 1 )[ 2 ];
		for ( let k = 1; k <= n; k ++ ) dense.push( [ ax + ( bx - ax ) * k / n, ay + ( by - ay ) * k / n, from + length * k / n ] );

	}

	const [ z0, z1 ] = ends.map( ( key ) => nodes.get( key ).z ), total = dense.at( - 1 )[ 2 ] || 1;
	bridge.points = dense.map( ( [ x, y, d ] ) => [ x, y, Math.max( z0 + ( z1 - z0 ) * d / total, groundAt( [ x, y ] ) + 0.8 ) ] );

}

bridges.sort( ( a, b ) => a.kind - b.kind );
polygons.sort( ( a, b ) => a.kind - b.kind || b.area - a.area );
roads.sort( ( a, b ) => a.kind - b.kind );
const out = [], put = ( points ) => { stats.points += points.length; for ( const [ x, y ] of points ) out.push( Math.round( x * 10 ), Math.round( y * 10 ) ); };
for ( const { kind, rings } of polygons ) { out.push( kind, rings.length ); for ( const ring of rings ) { out.push( ring.length ); put( ring ); } }
for ( const { kind, width, points } of roads ) { out.push( kind, Math.round( width * 10 ), points.length ); put( points ); }
for ( const { kind, width, points } of bridges ) { out.push( kind, Math.round( width * 10 ), points.length ); for ( const point of points ) out.push( ...point.map( ( v ) => Math.round( v * 10 ) ) ); stats.points += points.length; }
fs.writeFileSync( OUT, Buffer.from( Int32Array.from( out ).buffer ) );
console.log( stats, ( out.length * 4 / 1e6 ).toFixed( 1 ) + 'MB' );
