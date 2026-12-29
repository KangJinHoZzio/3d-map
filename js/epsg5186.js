// 위도·경도(WGS84) ↔ EPSG:5186(Korea 2000 중부원점) 변환. 횡단 메르카토르 급수식.
const A = 6378137, F = 1 / 298.257222101;
const E2 = F * ( 2 - F ), EP2 = E2 / ( 1 - E2 );
const LAT0 = 38 * Math.PI / 180, LNG0 = 127 * Math.PI / 180;
const X0 = 200000, Y0 = 600000;

function meridian( lat ) {

	return A * (
		( 1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256 ) * lat
		- ( 3 * E2 / 8 + 3 * E2 ** 2 / 32 + 45 * E2 ** 3 / 1024 ) * Math.sin( 2 * lat )
		+ ( 15 * E2 ** 2 / 256 + 45 * E2 ** 3 / 1024 ) * Math.sin( 4 * lat )
		- ( 35 * E2 ** 3 / 3072 ) * Math.sin( 6 * lat )
	);

}

export function toPlane( latDeg, lngDeg ) {

	const lat = latDeg * Math.PI / 180, lng = lngDeg * Math.PI / 180;
	const N = A / Math.sqrt( 1 - E2 * Math.sin( lat ) ** 2 );
	const T = Math.tan( lat ) ** 2, C = EP2 * Math.cos( lat ) ** 2, a = ( lng - LNG0 ) * Math.cos( lat );
	return [
		X0 + N * ( a + ( 1 - T + C ) * a ** 3 / 6 + ( 5 - 18 * T + T ** 2 + 72 * C - 58 * EP2 ) * a ** 5 / 120 ),
		Y0 + meridian( lat ) - meridian( LAT0 ) + N * Math.tan( lat ) * ( a ** 2 / 2 + ( 5 - T + 9 * C + 4 * C ** 2 ) * a ** 4 / 24 )
	];

}

export function toLatLng( x, y ) {

	// 정변환을 거꾸로 맞춰 가며 푼다. 서울 범위에서는 몇 번이면 충분하다.
	let lat = 37.55, lng = 127;
	for ( let i = 0; i < 8; i ++ ) {

		const [ px, py ] = toPlane( lat, lng );
		lat += ( y - py ) / 111000;
		lng += ( x - px ) / ( 111320 * Math.cos( lat * Math.PI / 180 ) );

	}

	return [ lat, lng ];

}
