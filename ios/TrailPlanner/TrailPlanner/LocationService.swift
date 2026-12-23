import CoreLocation
import Foundation

/// GPS et boussole. Pendant une sortie, la position continue d'être relevée écran éteint :
/// chaque point est numéroté et écrit sur le disque, la carte réclame ceux qu'elle a manqués.
@MainActor
final class LocationService: NSObject {
    var onFix: (([String: Any]) -> Void)?
    var onHeading: ((Double) -> Void)?
    var onStatus: ((String, Bool) -> Void)?

    private let manager = CLLocationManager()
    private let log = OutingLog()
    private var wanted = false
    private var compass = false
    private var recording = false
    private var active = true

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
        manager.activityType = .fitness
        manager.pausesLocationUpdatesAutomatically = false
        manager.headingFilter = 3
    }

    func start() {
        wanted = true
        apply()
    }

    func stop() {
        guard !recording else { return }
        wanted = false
        compass = false
        apply()
    }

    /// La boussole ne sert que lorsque la carte tourne avec le marcheur
    func setCompass(_ on: Bool) {
        compass = on
        apply()
    }

    /// `id` désigne la sortie : le même reprend le journal, un nouveau en ouvre un autre, vide l'efface
    func record(_ on: Bool, id: String) {
        log.open(id)
        recording = on && !id.isEmpty
        if recording { wanted = true }
        apply()
    }

    func fixes(after seq: Int) -> [[String: Any]] { log.fixes(after: seq) }

    func appIsActive(_ isActive: Bool) {
        active = isActive
        apply()
    }

    /// Met le GPS dans l'état voulu : il ne tourne en arrière-plan que pendant un enregistrement
    private func apply() {
        guard wanted else {
            manager.stopUpdatingLocation()
            manager.stopUpdatingHeading()
            return
        }
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .denied, .restricted:
            onStatus?("denied", false)
        default:
            manager.allowsBackgroundLocationUpdates = recording
            manager.showsBackgroundLocationIndicator = recording
            // Écran éteint : un point tous les 5 m suffit au tracé, et l'iPhone se rendort entre deux
            manager.distanceFilter = active ? kCLDistanceFilterNone : 5
            if active || recording { manager.startUpdatingLocation() } else { manager.stopUpdatingLocation() }
            if active && compass && CLLocationManager.headingAvailable() { manager.startUpdatingHeading() } else { manager.stopUpdatingHeading() }
            onStatus?("ok", manager.accuracyAuthorization == .reducedAccuracy)
        }
    }

    private func receive(_ locations: [CLLocation]) {
        for place in locations where place.horizontalAccuracy >= 0 && abs(place.timestamp.timeIntervalSinceNow) < 60 {
            var fix: [String: Any] = [
                "lng": place.coordinate.longitude,
                "lat": place.coordinate.latitude,
                "acc": place.horizontalAccuracy,
                "t": (place.timestamp.timeIntervalSince1970 * 1000).rounded(),
                "seq": 0,
            ]
            if place.verticalAccuracy > 0 {
                fix["alt"] = place.altitude
                fix["altAcc"] = place.verticalAccuracy
            }
            if place.speed >= 0 { fix["speed"] = place.speed }
            if place.course >= 0 { fix["course"] = place.course }
            if recording { fix = log.append(fix) }
            if active { onFix?(fix) } // sinon la carte est en veille : elle demandera la suite au réveil
        }
    }
}

extension LocationService: CLLocationManagerDelegate {
    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        MainActor.assumeIsolated { receive(locations) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
        let degrees = newHeading.trueHeading >= 0 ? newHeading.trueHeading : newHeading.magneticHeading
        guard newHeading.headingAccuracy >= 0 else { return }
        MainActor.assumeIsolated { onHeading?(degrees) }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated { apply() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // Une position momentanément introuvable revient d'elle-même ; seul un refus compte
        guard (error as? CLError)?.code == .denied else { return }
        MainActor.assumeIsolated { onStatus?("denied", false) }
    }
}
