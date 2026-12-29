// OpenStreetMap 길 자료와 서울시 따릉이 대여소 목록 → data/bike-route.json
// 자전거도로, 보행로, 횡단보도만 쓰고 차도와 계단은 후보에서 뺀다.
// 사용법: node tools/plan-bike-route.mjs <overpass 길.json> <대여소 행.json> data/bike-route.json [위경도 확인용.json]
//   길 자료: way["highway"](37.4805,126.9915,37.5135,127.0155); out tags geom;
//
// go, back: [x, y, 종류] (EPSG:5186, m). 종류는 앞 점에서 이 점까지의 길: 0 자전거도로, 2 보행로·횡단
import fs from 'node:fs';
import { toPlane, toLatLng } from '../js/epsg5186.js';

const [ , , WAYS, STATIONS, OUT, CHECK ] = process.argv;
if ( ! OUT ) throw new Error( '길 자료, 대여소 목록, 출력 파일이 필요합니다.' );
const read = ( file ) => JSON.parse( fs.readFileSync( file, 'utf8' ) );
const round = ( v ) => Math.round( v * 10 ) / 10;
const START = 4333, ISLAND = [ 37.511497, 126.9951002 ]; // 세빛섬 입구
const WALK = 1.8; // 걷는 길은 자전거도로보다 이만큼 멀게 친다

const rows = read( STATIONS ).filter( ( r ) => /^\d+$/.test( r.A ) && Number( r.E ) > 37 ).map( ( r ) => {

	const [ x, y ] = toPlane( Number( r.E ), Number( r.F ) );
	return { id: Number( r.A ), name: r.B.trim(), racks: ( Number( r.H ) || 0 ) + ( Number( r.I ) || 0 ), x: round( x ), y: round( y ) };

} );
const station = ( id ) => { const s = rows.find( ( r ) => r.id === id ); return [ s.x, s.y ]; };

const ways = read( WAYS ).elements.filter( ( w ) => w.type === 'way' ).map( ( w ) => ( { id: w.id, tags: w.tags, points: w.geometry.map( ( p ) => toPlane( p.lat, p.lon ).map( round ) ) } ) );

// 효령로 남쪽 보도는 길 자료에 선이 없다. GIS건물통합정보 외곽선에서 남쪽 건물 앞면은 중심선에서 14.8~22.8m(중앙값 17.4m)다.
// 보도 너비 자료가 없어, 가장 가까운 앞면에서 2m 앞인 12.8m 자리로 어림한다(2026-12-29).
const OFFSET = 12.8;
const road = ways.find( ( w ) => w.id === 218966979 ).points, west = ways.find( ( w ) => w.id === 1481658428 );
const sidewalk = road.map( ( p, i ) => {

	const a = road[ Math.max( 0, i - 1 ) ], b = road[ Math.min( road.length - 1, i + 1 ) ], l = Math.hypot( b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ] );
	return [ p[ 0 ] + ( b[ 1 ] - a[ 1 ] ) / l * OFFSET, p[ 1 ] - ( b[ 0 ] - a[ 0 ] ) / l * OFFSET ];

} );

function project( [ x, y ], line ) {

	let best = { d: Infinity };
	for ( let i = 1; i < line.length; i ++ ) {

		const [ ax, ay ] = line[ i - 1 ], dx = line[ i ][ 0 ] - ax, dy = line[ i ][ 1 ] - ay, t = Math.min( 1, Math.max( 0, ( ( x - ax ) * dx + ( y - ay ) * dy ) / ( dx * dx + dy * dy || 1 ) ) );
		const p = [ ax + dx * t, ay + dy * t ], d = Math.hypot( p[ 0 ] - x, p[ 1 ] - y );
		if ( d < best.d ) best = { d, i, p: p.map( round ) };

	}

	return best;

}

function meet( one, two ) { // 두 선이 만나는 곳

	for ( let i = 1; i < one.length; i ++ ) for ( let j = 1; j < two.length; j ++ ) {

		const [ a, b, c, d ] = [ one[ i - 1 ], one[ i ], two[ j - 1 ], two[ j ] ], ux = b[ 0 ] - a[ 0 ], uy = b[ 1 ] - a[ 1 ], vx = d[ 0 ] - c[ 0 ], vy = d[ 1 ] - c[ 1 ], n = ux * vy - uy * vx;
		const t = ( ( c[ 0 ] - a[ 0 ] ) * vy - ( c[ 1 ] - a[ 1 ] ) * vx ) / n, s = ( ( c[ 0 ] - a[ 0 ] ) * uy - ( c[ 1 ] - a[ 1 ] ) * ux ) / n;
		if ( t >= 0 && t <= 1.2 && s >= 0 && s <= 1 ) return { i, j, p: [ a[ 0 ] + ux * t, a[ 1 ] + uy * t ].map( round ) };

	}

	throw new Error( '효령로 보도와 반포대로 자전거길이 만나지 않습니다.' );

}

const from = project( station( START ), sidewalk ), corner = meet( sidewalk, west.points );
ways.push( { id: 'hyoryeong-south', tags: { highway: 'footway', footway: 'sidewalk' }, points: [ from.p, ...sidewalk.slice( from.i, corner.i ).map( ( p ) => p.map( round ) ), corner.p ] } );
west.points.splice( corner.j, 0, corner.p );

// ---- 가장 가까운 길 ----

const graph = new Map(), at = ( p ) => p.join();
const link = ( a, b, edge ) => { if ( ! graph.has( at( a ) ) ) graph.set( at( a ), { p: a, edges: [] } ); graph.get( at( a ) ).edges.push( { to: at( b ), ...edge } ); };
for ( const { id, tags, points } of ways ) {

	const cycle = tags.highway === 'cycleway';
	if ( ! cycle && ! [ 'footway', 'path', 'pedestrian' ].includes( tags.highway ) ) continue;
	if ( [ 'no', 'private' ].includes( tags.access ) || tags.indoor === 'yes' || tags.bicycle === 'no' && tags.foot === 'no' ) continue;
	for ( let i = 1; i < points.length; i ++ ) {

		const length = Math.hypot( points[ i ][ 0 ] - points[ i - 1 ][ 0 ], points[ i ][ 1 ] - points[ i - 1 ][ 1 ] );
		link( points[ i - 1 ], points[ i ], { id, length, cost: length * ( cycle ? 1 : WALK ), kind: cycle ? 0 : 2 } );
		const against = cycle && tags.oneway === 'yes'; // 일방통행 자전거길을 거스르면 끌고 간다
		link( points[ i ], points[ i - 1 ], { id, length, cost: length * ( cycle && ! against ? 1 : WALK ), kind: cycle && ! against ? 0 : 2 } );

	}

}

function nearest( p ) {

	let best, distance = Infinity;
	for ( const [ key, node ] of graph ) { const d = Math.hypot( node.p[ 0 ] - p[ 0 ], node.p[ 1 ] - p[ 1 ] ); if ( d < distance ) { distance = d; best = key; } }
	if ( distance > 40 ) throw new Error( `가까운 길이 ${ Math.round( distance ) }m 떨어져 있습니다.` );
	return best;

}

function route( start, end ) {

	const cost = new Map( [ [ start, 0 ] ] ), came = new Map(), done = new Set();
	for ( ;; ) {

		let now, least = Infinity;
		for ( const [ key, value ] of cost ) if ( ! done.has( key ) && value < least ) { least = value; now = key; }
		if ( now === undefined ) throw new Error( '차도를 빼면 길이 이어지지 않습니다.' );
		if ( now === end ) break;
		done.add( now );
		for ( const edge of graph.get( now ).edges ) if ( least + edge.cost < ( cost.get( edge.to ) ?? Infinity ) ) { cost.set( edge.to, least + edge.cost ); came.set( edge.to, { now, edge } ); }

	}

	const line = [], used = [];
	for ( let key = end; ; ) {

		const step = came.get( key );
		line.unshift( [ ...graph.get( key ).p, step?.edge.kind ?? 0 ] );
		if ( ! step ) break;
		used.unshift( step.edge );
		key = step.now;

	}

	line[ 0 ][ 2 ] = line[ 1 ][ 2 ];
	return { line, used };

}

const island = nearest( toPlane( ...ISLAND ) ), go = route( at( from.p ), island ), back = route( island, at( from.p ) );
const stations = rows.filter( ( s ) => Math.min( project( [ s.x, s.y ], go.line ).d, project( [ s.x, s.y ], back.line ).d ) < 300 );
fs.writeFileSync( OUT, JSON.stringify( { go: go.line, back: back.line, stations } ) );
if ( CHECK ) fs.writeFileSync( CHECK, JSON.stringify( [ go, back ].map( ( r ) => r.line.map( ( p ) => [ ...toLatLng( p[ 0 ], p[ 1 ] ), p[ 2 ] ] ) ) ) );
for ( const [ name, r ] of [ [ '가는 길', go ], [ '돌아오는 길', back ] ] ) {

	const sum = ( kind ) => Math.round( r.used.reduce( ( s, e ) => kind === undefined || e.kind === kind ? s + e.length : s, 0 ) );
	console.log( name, sum(), 'm / 자전거도로', sum( 0 ), '보행로·횡단', sum( 2 ), '차도', r.used.filter( ( e ) => ! /^(cycleway|footway|path|pedestrian)$/.test( ways.find( ( w ) => w.id === e.id ).tags.highway ) ).length );
	console.log( '  ', r.used.reduce( ( o, e ) => { if ( o.at( - 1 )?.id === e.id ) o.at( - 1 ).m += e.length; else o.push( { id: e.id, m: e.length, k: e.kind } ); return o; }, [] ).map( ( e ) => `${ e.id }:${ e.k }:${ Math.round( e.m ) }` ).join( ' ' ) );

}

console.log( '대여소', stations.length, stations.map( ( s ) => s.id ).join( ' ' ) );
