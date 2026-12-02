namespace FmDataBridge.StaffLimits;

/// <summary>
/// A managed copy of one of FM's typed values. FM recycles its values once an update has been
/// handled, so the channel hook copies what it needs while FM still owns the value. Values no
/// read uses, such as booleans, are left out.
/// </summary>
internal abstract record FmValue;

internal sealed record FmNumber(long Value) : FmValue;

internal sealed record FmText(string Value) : FmValue;

/// <summary>FM's record: values under four-character keys read as big-endian numbers.</summary>
internal sealed record FmRecord(IReadOnlyDictionary<uint, FmValue> Items) : FmValue
{
    public T? Get<T>(uint key)
        where T : FmValue =>
        Items.TryGetValue(key, out var value) ? value as T : null;
}

internal sealed record FmList(IReadOnlyList<FmValue> Items) : FmValue
{
    /// <summary>Entries FM sent that the copy could not read, so <see cref="Items"/> lacks them.</summary>
    public int Unread { get; init; }
}

/// <summary>FM's reference to a database record: the table in the top byte and the index below.</summary>
internal sealed record FmReference(int DatabaseReference) : FmValue;
